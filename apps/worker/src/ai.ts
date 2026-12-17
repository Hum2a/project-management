import {
  AI_CACHE_TTL_MS,
  AI_DAILY_CALL_CAP,
  AI_SITE_DAILY_CALL_CAP,
  WORKERS_AI_MODEL,
  narrativeIsGrounded,
  readAiText,
  sha256Hex,
  stableJson,
  summaryPrompt,
} from "@pm/core";
import type { Sql } from "./db.ts";
import type { Env } from "./env.ts";

export interface NarrativeResult {
  configured: boolean;
  text: string | null;
  model: string | null;
  cached: boolean;
  limited: boolean;
  limitedReason: "account" | "site" | null;
  /** True when cache-only mode found nothing; refresh=1 would generate. */
  pending: boolean;
  generatedAt: string | null;
}

const empty: NarrativeResult = {
  configured: false, text: null, model: null, cached: false, limited: false, limitedReason: null, pending: false, generatedAt: null,
};

async function remember(
  sql: Sql,
  input: { cacheKey: string; kind: string; subjectId: string; body: string },
): Promise<void> {
  const expires = new Date(Date.now() + AI_CACHE_TTL_MS).toISOString();
  await sql`INSERT INTO ai_cache (cache_key, kind, subject_id, model, body, expires_at)
    VALUES (${input.cacheKey}, ${input.kind}, ${input.subjectId}, ${WORKERS_AI_MODEL}, ${input.body}, ${expires}::timestamptz)
    ON CONFLICT (account_id, cache_key) DO UPDATE SET body = EXCLUDED.body, model = EXCLUDED.model, expires_at = EXCLUDED.expires_at, created_at = now()`;
}

/**
 * Reserve one call against BOTH the per-account cap and the site-wide cap
 * (PRJ-774) in a single statement. If the account cap refuses after the site
 * counter moved, the third CTE hands the site slot back, so neither counter
 * ever counts a call that did not happen.
 */
async function reserveCall(sql: Sql): Promise<"ok" | "account" | "site"> {
  const rows = await sql`
    WITH site AS (
      INSERT INTO ai_site_usage (day, calls)
      VALUES ((now() AT TIME ZONE 'UTC')::date, 1)
      ON CONFLICT (day) DO UPDATE SET calls = ai_site_usage.calls + 1
      WHERE ai_site_usage.calls < ${AI_SITE_DAILY_CALL_CAP}
      RETURNING calls
    ), account AS (
      INSERT INTO ai_usage (day, calls)
      SELECT (now() AT TIME ZONE 'UTC')::date, 1 FROM site
      ON CONFLICT (account_id, day) DO UPDATE SET calls = ai_usage.calls + 1
      WHERE ai_usage.calls < ${AI_DAILY_CALL_CAP}
      RETURNING calls
    ), refund AS (
      UPDATE ai_site_usage SET calls = calls - 1
      WHERE day = (now() AT TIME ZONE 'UTC')::date
        AND EXISTS (SELECT 1 FROM site) AND NOT EXISTS (SELECT 1 FROM account)
      RETURNING calls
    )
    SELECT (SELECT count(*) FROM site) AS site_ok, (SELECT count(*) FROM account) AS account_ok`;
  if (Number(rows[0]?.account_ok ?? 0) > 0) return "ok";
  return Number(rows[0]?.site_ok ?? 0) > 0 ? "account" : "site";
}

async function runModel(env: Env, system: string, user: string): Promise<string | null> {
  if (!env.AI) return null;
  try {
    const raw = await env.AI.run(WORKERS_AI_MODEL, {
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      max_tokens: 320,
    });
    return readAiText(raw);
  } catch {
    return null;
  }
}

export async function narrate(
  env: Env,
  sql: Sql,
  input: { kind: string; subjectId: string; facts: unknown; refresh?: boolean; cacheOnly?: boolean },
): Promise<NarrativeResult> {
  if (!env.AI) return empty;
  const cacheKey = `${input.kind}:${input.subjectId}:${(await sha256Hex(stableJson(input.facts))).slice(0, 24)}`;
  if (!input.refresh) {
    const cached = await sql`SELECT body, model, created_at FROM ai_cache WHERE cache_key = ${cacheKey} AND expires_at > now()`;
    const row = cached[0];
    if (row && typeof row.body === "string") {
      return {
        configured: true,
        text: row.body,
        model: typeof row.model === "string" ? row.model : WORKERS_AI_MODEL,
        cached: true,
        limited: false,
        limitedReason: null,
        pending: false,
        generatedAt: row.created_at instanceof Date ? row.created_at.toISOString()
          : typeof row.created_at === "string" ? row.created_at : null,
      };
    }
    // PRJ-609: normal page GETs never wait on Workers AI.
    if (input.cacheOnly) {
      return { configured: true, text: null, model: null, cached: false, limited: false, limitedReason: null, pending: true, generatedAt: null };
    }
  }
  const reserved = await reserveCall(sql);
  if (reserved !== "ok") {
    return { configured: true, text: null, model: WORKERS_AI_MODEL, cached: false, limited: true, limitedReason: reserved, pending: false, generatedAt: null };
  }
  const prompt = summaryPrompt(input.facts);
  const text = await runModel(env, prompt.system, prompt.user);
  if (!text || !narrativeIsGrounded(text, input.facts)) {
    return { configured: true, text: null, model: WORKERS_AI_MODEL, cached: false, limited: false, limitedReason: null, pending: false, generatedAt: null };
  }
  await remember(sql, { cacheKey, kind: input.kind, subjectId: input.subjectId, body: text });
  return {
    configured: true, text, model: WORKERS_AI_MODEL, cached: false, limited: false, limitedReason: null,
    pending: false, generatedAt: new Date().toISOString(),
  };
}

/** Classifies a question into the query catalog. The model never supplies SQL. */
export async function classifyQuestion(env: Env, sql: Sql, question: string, catalog: string): Promise<string | null> {
  if (!env.AI) return null;
  const cacheKey = `ask-route:${(await sha256Hex(question.trim().toLowerCase())).slice(0, 24)}`;
  const cached = await sql`SELECT body FROM ai_cache WHERE cache_key = ${cacheKey} AND expires_at > now()`;
  if (typeof cached[0]?.body === "string") return cached[0].body;
  if ((await reserveCall(sql)) !== "ok") return null;
  const text = await runModel(
    env,
    "Choose one query from the catalog. Reply with JSON only: {\"queryId\": string or null, \"params\": {}}. Do not write SQL.",
    `${catalog}\n\nQuestion: ${question.slice(0, 500)}`,
  );
  if (!text) return null;
  await remember(sql, { cacheKey, kind: "ask-route", subjectId: question.slice(0, 80), body: text });
  return text;
}
