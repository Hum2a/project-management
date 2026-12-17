import { currentAccount } from "./account-scope.ts";
import { draftColumn } from "./draft.ts";
import {
  AGENT_IDENTITIES,
  agentIdentity,
  agentKeysMatching,
  agentMatchesSearch,
  groupAgentsByProduct,
  applyFieldset,
  briefCiState,
  bucketDurations,
  buildBlockersReport,
  calendarDay,
  canonicalAgentKey,
  canonicalAgentSql,
  classifySearch,
  compareBriefWork,
  headlineOptions,
  likePattern,
  parseMetaInclude,
  parsePendingPage,
  type MetaSection,
  completionStreak,
  DEFAULT_TIME_ZONE,
  fieldsetEcho,
  isPullRequestUrl,
  issueFilterSql,
  issuesToCsv,
  issuePageSize,
  priorityLabel,
  projectAttentionReasons,
  projectEta,
  projectHealth,
  relationFromSide,
  KNOWN_AGENTS,
  median,
  resolveScope,
  resolveTimeZone,
  STALE_AFTER_MS,
  suggestProjectNextActions,
  type BlockerEdgeInput,
  type BlockerIssueInput,
  type BlockersReport,
  type InsightIssue,
  type InsightProject,
  type ParsedFieldset,
  type ResolvedScope,
  REVIEW_BUCKETS,
  bucketCounts,
  bucketPulls,
  reviewBucket,
  reviewChecklist,
  type ReviewBucket,
} from "@pm/core";
import { agentSql, timeSql } from "./analytics.ts";
import { day, nullableNum, num, text, readAll, type Sql } from "./db.ts";
import { attachmentsForIssue } from "./attachments.ts";
import { readFilter, sourceSql, statsSql, type ReadFilter } from "./filter.ts";

import { ALL, zoneName, weekStartSql, localTs, dayIsNext, REVIEW_AT_WEEK, ISSUE_COLUMNS, issueItem, ISSUE_FROM } from "./read-shared.ts";

/** Search reads (PRJ-755). */
export async function meta(sql: Sql, _filter: ReadFilter = ALL, include?: string | null) {
  const parsed = parseMetaInclude(include);
  if (!parsed.ok) return { error: parsed.error };
  const want = new Set<MetaSection>(parsed.sections);
  // PRJ-614: only query/return requested sections; no include = all (compat).
  // One round trip (readAll): the scoped client otherwise sends each
  // Promise.all query as its own HTTP transaction (batch 6 meta latency).
  const none = sql`SELECT NULL AS none WHERE false`;
  const [agentRows, projectRows, milestoneRows, stateRows, labelRows, teamRows, assigneeRows, cycleRows, estimateRows, sourceRows, scopeRows] = await readAll(sql, [
    (want.has("agents") || want.has("identities")) ? sql`SELECT DISTINCT ${sql.unsafe(canonicalAgentSql("agent_key"))} AS agent_key FROM issues WHERE agent_key IS NOT NULL AND agent_key <> '' ORDER BY 1` : none,
    want.has("projects") ? sql`SELECT id, name FROM projects ORDER BY name` : none,
    want.has("milestones") ? sql`SELECT id, name, project_id FROM milestones ORDER BY name` : none,
    want.has("states") ? sql`SELECT DISTINCT state_name, state_type FROM issues WHERE state_name IS NOT NULL ORDER BY 1` : none,
    want.has("labels") ? sql`SELECT id, name FROM labels WHERE is_group = false AND deleted_at IS NULL ORDER BY name` : none,
    want.has("teams") ? sql`SELECT id, key, name FROM teams ORDER BY key NULLS LAST, name` : none,
    want.has("assignees") ? sql`SELECT id, coalesce(display_name, name) AS name FROM users ORDER BY 2` : none,
    want.has("cycles") ? sql`SELECT id, name, number FROM cycles ORDER BY ends_at DESC NULLS LAST, number DESC NULLS LAST` : none,
    want.has("estimates") ? sql`SELECT DISTINCT estimate FROM issues WHERE estimate IS NOT NULL ORDER BY 1` : none,
    want.has("sources") ? sql`SELECT id, kind, name FROM sources ORDER BY kind, name` : none,
    want.has("scopes") ? sql`SELECT id, COALESCE(name, key, id) AS label, COALESCE(source_kind, 'linear') AS source_kind FROM teams ORDER BY name` : none,
  ]);
  const metaAgents = [...new Set(agentRows.map((row) => canonicalAgentKey(String(row.agent_key)) ?? String(row.agent_key)))].sort();
  const out: Record<string, unknown> = { include: parsed.sections };
  if (want.has("agents")) out.agents = metaAgents;
  if (want.has("identities")) {
    out.agentIdentities = metaAgents.map((key) => agentIdentity(key)).filter(Boolean);
    out.agentProducts = [...new Set(metaAgents.map((key) => agentIdentity(key)?.product).filter(Boolean))].sort();
    out.agentGroups = groupAgentsByProduct(metaAgents, (key) => key).map((group) => ({
      product: group.product,
      agents: group.agents.map((key) => agentIdentity(key)).filter(Boolean),
    }));
  }
  if (want.has("projects")) out.projects = projectRows.map((row) => ({ id: String(row.id), name: text(row.name) }));
  if (want.has("milestones")) out.milestones = milestoneRows.map((row) => ({ id: String(row.id), name: text(row.name), projectId: text(row.project_id) }));
  if (want.has("states")) out.states = stateRows.map((row) => ({ name: text(row.state_name), type: text(row.state_type) }));
  if (want.has("labels")) out.labels = labelRows.map((row) => ({ id: String(row.id), name: text(row.name) }));
  if (want.has("teams")) out.teams = teamRows.map((row) => ({ id: String(row.id), key: text(row.key), name: text(row.name) }));
  if (want.has("assignees")) out.assignees = assigneeRows.map((row) => ({ id: String(row.id), name: text(row.name) }));
  if (want.has("cycles")) out.cycles = cycleRows.map((row) => ({ id: String(row.id), name: text(row.name), number: nullableNum(row.number) }));
  if (want.has("estimates")) out.estimates = estimateRows.map((row) => num(row.estimate));
  if (want.has("sources")) out.sources = sourceRows.map((row) => ({ id: String(row.id), kind: text(row.kind), name: text(row.name) }));
  if (want.has("scopes")) out.scopes = scopeRows.map((row) => ({ id: String(row.id), label: text(row.label) ?? String(row.id), sourceKind: text(row.source_kind) ?? "linear" }));
  return out;
}

// PRJ-613: full-text readiness is a schema fact; check once per isolate
// (re-check after 10 min so a fresh migration is picked up without restart).
let searchReadyCache: { ready: boolean; at: number } | null = null;
export function resetSearchReadyCacheForTest(): void { searchReadyCache = null; }
async function searchVectorReady(sql: Sql): Promise<boolean> {
  if (searchReadyCache && Date.now() - searchReadyCache.at < 10 * 60 * 1000) return searchReadyCache.ready;
  const rows = await sql`SELECT count(*)::int AS ready FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'search_vector'
      AND table_name IN ('issues', 'comments', 'documents')`;
  const ready = num(rows[0]?.ready) === 3;
  searchReadyCache = { ready, at: Date.now() };
  return ready;
}

export async function search(sql: Sql, q: string) {
  const classified = classifySearch(q);
  if (classified.mode === "empty") {
    return { mode: classified.mode, issues: [], projects: [], agents: [], comments: [], documents: [] };
  }
  const mode = classified.mode === "fulltext" && (await searchVectorReady(sql)) ? "fulltext" : "prefix";
  const term = likePattern(classified.text);
  const identityMatches = AGENT_IDENTITIES.filter((identity) => agentMatchesSearch(identity.key, classified.text)).map((identity) => identity.key);
  // PRJ-612/613: section queries are independent — run concurrently.
  const [projectsFound, agentsFound, issues, commentsFound, documentsFound] = await Promise.all([
    sql`SELECT id, name FROM projects WHERE name ILIKE ${term} ESCAPE '\' ORDER BY name LIMIT 5`,
    sql`SELECT ${sql.unsafe(canonicalAgentSql("agent_key"))} AS agent_key, count(*)::int AS done FROM issues
      WHERE agent_key IS NOT NULL AND (agent_key ILIKE ${term} ESCAPE '\' OR ${sql.unsafe(canonicalAgentSql("agent_key"))} IN (${sql.unsafe(identityMatches.map((key) => `'${key}'`).join(", ") || "''")}))
      GROUP BY 1 ORDER BY done DESC LIMIT 5`,
    mode === "fulltext"
      ? sql`SELECT id, identifier, display_id, title, agent_key,
          ts_headline('english', coalesce(title, '') || ' ' || coalesce(description, ''), websearch_to_tsquery('english', ${classified.text}), ${headlineOptions()}) AS snippet
        FROM issues
        WHERE search_vector @@ websearch_to_tsquery('english', ${classified.text})
          OR identifier ILIKE ${term} ESCAPE '\'
          OR coalesce(display_id, '') ILIKE ${term} ESCAPE '\'
          OR title ILIKE ${term} ESCAPE '\'
        ORDER BY ts_rank(search_vector, websearch_to_tsquery('english', ${classified.text})) DESC NULLS LAST, updated_at DESC NULLS LAST
        LIMIT 12`
      : sql`SELECT id, identifier, display_id, title, agent_key, left(coalesce(title, identifier, ''), 160) AS snippet FROM issues
        WHERE identifier ILIKE ${term} ESCAPE '\' OR coalesce(display_id, '') ILIKE ${term} ESCAPE '\' OR title ILIKE ${term} ESCAPE '\' OR coalesce(description, '') ILIKE ${term} ESCAPE '\'
        ORDER BY updated_at DESC NULLS LAST LIMIT 12`,
    mode === "fulltext"
      ? sql`SELECT c.id, c.body, i.id AS issue_id, i.identifier, i.title,
          ts_headline('english', coalesce(c.body, ''), websearch_to_tsquery('english', ${classified.text}), ${headlineOptions()}) AS snippet
        FROM comments c INNER JOIN issues i ON i.id = c.issue_id
        WHERE c.deleted_at IS NULL AND c.search_vector @@ websearch_to_tsquery('english', ${classified.text})
        ORDER BY ts_rank(c.search_vector, websearch_to_tsquery('english', ${classified.text})) DESC NULLS LAST
        LIMIT 8`
      : sql`SELECT c.id, c.body, i.id AS issue_id, i.identifier, i.title, left(coalesce(c.body, ''), 160) AS snippet
        FROM comments c INNER JOIN issues i ON i.id = c.issue_id
        WHERE c.deleted_at IS NULL AND coalesce(c.body, '') ILIKE ${term} ESCAPE '\'
        ORDER BY c.created_at DESC NULLS LAST LIMIT 8`,
    mode === "fulltext"
      ? sql`SELECT id, title, project_id,
          ts_headline('english', coalesce(title, '') || ' ' || coalesce(content, ''), websearch_to_tsquery('english', ${classified.text}), ${headlineOptions()}) AS snippet
        FROM documents
        WHERE deleted_at IS NULL AND search_vector @@ websearch_to_tsquery('english', ${classified.text})
        ORDER BY ts_rank(search_vector, websearch_to_tsquery('english', ${classified.text})) DESC NULLS LAST
        LIMIT 8`
      : sql`SELECT id, title, project_id, left(coalesce(title, ''), 160) AS snippet FROM documents
        WHERE deleted_at IS NULL AND (coalesce(title, '') ILIKE ${term} ESCAPE '\' OR coalesce(content, '') ILIKE ${term} ESCAPE '\')
        ORDER BY updated_at DESC NULLS LAST LIMIT 8`,
  ]);
  return {
    mode,
    issues: issues.map((row) => ({
      id: String(row.id),
      identifier: text(row.identifier),
      displayId: text(row.display_id),
      title: text(row.title),
      agentKey: canonicalAgentKey(text(row.agent_key)),
      snippet: text(row.snippet),
    })),
    projects: projectsFound.map((row) => ({ id: String(row.id), name: text(row.name) })),
    agents: agentsFound.map((row) => {
      const agentKey = canonicalAgentKey(text(row.agent_key));
      const identity = agentIdentity(agentKey);
      return {
        agentKey,
        product: identity?.product ?? null,
        nickname: identity?.nickname ?? null,
        displayName: identity?.displayName ?? agentKey,
        done: num(row.done),
      };
    }),
    comments: commentsFound.map((row) => ({
      id: String(row.id),
      body: text(row.body),
      issueId: String(row.issue_id),
      issueIdentifier: text(row.identifier),
      issueTitle: text(row.title),
      snippet: text(row.snippet),
    })),
    documents: documentsFound.map((row) => ({
      id: String(row.id),
      title: text(row.title),
      projectId: text(row.project_id),
      snippet: text(row.snippet),
    })),
  };
}

export async function documentDetail(sql: Sql, id: string) {
  const rows = await sql`SELECT d.id, d.title, d.content, d.project_id, d.url, d.updated_at, p.name AS project_name
    FROM documents d LEFT JOIN projects p ON p.id = d.project_id
    WHERE d.id = ${id} AND d.deleted_at IS NULL LIMIT 1`;
  const row = rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    title: text(row.title),
    content: text(row.content),
    projectId: text(row.project_id),
    projectName: text(row.project_name),
    url: text(row.url),
    updatedAt: text(row.updated_at),
  };
}

export async function yearRecap(sql: Sql, year: number, zone = "Europe/London") {
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const safeYear = Number.isFinite(year) && year >= 2000 && year <= currentYear + 1 ? year : currentYear;
  const start = `${safeYear}-01-01T00:00:00Z`;
  const end =
    safeYear === currentYear
      ? now.toISOString()
      : `${safeYear + 1}-01-01T00:00:00Z`;
  const localDay = `to_char(${localTs("completed_at", zone)}, 'YYYY-MM-DD')`;
  const localHour = `extract(hour from ${localTs("completed_at", zone)})::int`;

  const totals = await sql`SELECT count(*)::int AS shipped
    FROM issues
    WHERE completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz AND deleted_at IS NULL`;

  const topAgents = await sql`SELECT ${sql.unsafe(canonicalAgentSql("agent_key"))} AS agent_key, count(*)::int AS done
    FROM issues
    WHERE completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz AND deleted_at IS NULL AND agent_key IS NOT NULL AND agent_key <> ''
    GROUP BY 1 ORDER BY done DESC LIMIT 3`;

  const busiest = await sql`SELECT ${sql.unsafe(localDay)} AS day, count(*)::int AS done
    FROM issues
    WHERE completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz AND deleted_at IS NULL
    GROUP BY 1 ORDER BY done DESC LIMIT 1`;

  const favoriteHour = await sql`SELECT ${sql.unsafe(localHour)} AS hour, count(*)::int AS done
    FROM issues
    WHERE completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz AND deleted_at IS NULL
    GROUP BY 1 ORDER BY done DESC LIMIT 1`;

  const topProject = await sql`SELECT p.id, p.name, count(*)::int AS done
    FROM issues i
    LEFT JOIN projects p ON p.id = i.project_id
    WHERE i.completed_at >= ${start}::timestamptz AND i.completed_at < ${end}::timestamptz AND i.deleted_at IS NULL
    GROUP BY p.id, p.name ORDER BY done DESC LIMIT 1`;

  const streakRows = await sql`SELECT ${sql.unsafe(localDay)} AS day FROM issues
    WHERE completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz AND deleted_at IS NULL
    GROUP BY 1 ORDER BY 1`;

  const sortedDays = streakRows.map((row) => String(row.day)).sort();
  let longestStreak = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of sortedDays) {
    if (previous && dayIsNext(previous, day)) run += 1;
    else run = 1;
    longestStreak = Math.max(longestStreak, run);
    previous = day;
  }

  return {
    year: safeYear,
    shipped: num(totals[0]?.shipped),
    topAgents: topAgents.map((row) => ({
      agentKey: text(row.agent_key),
      done: num(row.done),
    })),
    busiestDay: busiest[0] ? { day: String(busiest[0].day), done: num(busiest[0].done) } : null,
    favoriteHour: favoriteHour[0] ? { hour: num(favoriteHour[0].hour), done: num(favoriteHour[0].done) } : null,
    biggestProject: topProject[0]
      ? { id: text(topProject[0].id), name: text(topProject[0].name), done: num(topProject[0].done) }
      : null,
    longestStreakDays: longestStreak,
  };
}

