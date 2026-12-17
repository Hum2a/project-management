import { summaryIsGrounded, type DigestModel } from "@pm/core";
import type { Sql } from "./db.ts";
import type { Env } from "./env.ts";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

function factsFor(model: DigestModel): Record<string, number | string | null> {
  const leader = [...model.agents].sort((left, right) => right.completed.length - left.completed.length)[0];
  return {
    done: model.glance.done,
    opened: model.glance.opened,
    inProgress: model.glance.inProgress,
    pullsMerged: model.glance.pullsMerged,
    needsCall: model.needsCall.length,
    leader: leader && leader.completed.length > 0 ? leader.name : "",
    leaderDone: leader?.completed.length ?? 0,
  };
}

function readText(result: unknown): string | null {
  if (typeof result === "string") return result.trim() || null;
  if (!result || typeof result !== "object") return null;
  const record = result as { response?: unknown };
  return typeof record.response === "string" && record.response.trim() ? record.response.trim() : null;
}

/** Keeps the template summary when Workers AI is missing, over budget, or ungrounded. */
export async function withAiSummary(env: Env, sql: Sql, model: DigestModel): Promise<DigestModel> {
  if (!env.AI) return model;
  const facts = factsFor(model);
  try {
    const cached = await sql`SELECT body FROM digest_summaries WHERE date = ${model.date}::date`;
    const saved = typeof cached[0]?.body === "string" ? cached[0].body.trim() : "";
    if (saved && summaryIsGrounded(saved, facts)) return { ...model, summary: { text: saved, source: "ai" } };
    const raw = await env.AI.run(MODEL, {
      messages: [
        {
          role: "system",
          content: "Write one or two short sentences for a daily project digest. Use only the JSON numbers and the leader name. Do not invent counts.",
        },
        { role: "user", content: JSON.stringify(facts) },
      ],
      max_tokens: 120,
    });
    const text = readText(raw);
    if (!text || !summaryIsGrounded(text, facts)) return model;
    await sql`INSERT INTO digest_summaries (date, body) VALUES (${model.date}::date, ${text})
      ON CONFLICT (account_id, date) DO UPDATE SET body = EXCLUDED.body, created_at = now()`;
    return { ...model, summary: { text, source: "ai" } };
  } catch {
    return model;
  }
}
