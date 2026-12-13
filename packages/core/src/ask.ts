import { addDays, isIsoDate, mondayOf } from "./weekly.ts";

export const ASK_QUERIES = {
  top_closer: {
    description: "Which agent completed the most issues in a date range, with an optional word such as bug.",
    params: ["from", "to", "match"],
  },
  completions_by_agent: {
    description: "How many issues each agent completed in a date range.",
    params: ["from", "to"],
  },
  agent_completed: {
    description: "Which issues one agent completed in a date range.",
    params: ["agent", "from", "to"],
  },
  blocked_issues: {
    description: "Which issues are blocked, optionally for one agent or project.",
    params: ["agent", "project"],
  },
  stale_issues: {
    description: "Which in-progress issues have had no update for 7 days.",
    params: ["agent"],
  },
  in_review: {
    description: "Which issues are in review, optionally for one agent or project.",
    params: ["agent", "project"],
  },
  project_status: {
    description: "Completed, in progress, and blocked counts for one project.",
    params: ["project"],
  },
  open_by_agent: {
    description: "How many issues each agent has in progress or in review.",
    params: [],
  },
  github_pending: {
    description: "How many open GitHub issues are labelled linear-pending.",
    params: [],
  },
  idle_agents: {
    description: "Which agents have in-progress work that has not been updated for 14 days.",
    params: [],
  },
} as const;

export type AskQueryId = keyof typeof ASK_QUERIES;

export interface AskContext {
  agents: readonly string[];
  projects: readonly string[];
  now: Date;
}

export interface AskPlan {
  queryId: AskQueryId;
  params: Record<string, string>;
}

const QUERY_IDS = new Set<string>(Object.keys(ASK_QUERIES));

export function routeQuestion(question: string, context: AskContext): AskPlan | null {
  const text = question.trim().toLowerCase().replace(/\s+/g, " ");
  if (text.length < 3 || text.length > 500) return null;
  const range = detectRange(text, context.now);
  const agent = detectAgent(text, context.agents);
  const project = detectProject(text, context.projects);
  const match = detectMatch(text);

  if (/\bgithub\b|\blinear-pending\b|\bpending issues?\b/.test(text)) return plan("github_pending", {});
  if (/\bidle\b/.test(text) && /\bagents?\b/.test(text)) return plan("idle_agents", {});
  if (/\bstale\b|\bno update\b|\buntouched\b/.test(text)) return plan("stale_issues", agent ? { agent } : {});
  if (/\bin review\b|\breview\b/.test(text) && !/\bclosed\b|\bcompleted\b|\bfinished\b/.test(text)) {
    return plan("in_review", compact({ agent, project }));
  }
  if (/\bblocked\b|\bstuck\b/.test(text)) return plan("blocked_issues", compact({ agent, project }));
  if (project && /\b(status|progress|how is|how's|update on)\b/.test(text)) return plan("project_status", { project });
  if (/\b(in progress|working on|wip|open work)\b/.test(text) && !/\bcompleted\b|\bclosed\b|\bfinished\b/.test(text)) {
    return plan("open_by_agent", {});
  }

  const aboutCompletions = /\b(closed|completed|completion|finished|shipped|done)\b/.test(text);
  const wantsTop = /\b(most|top|which agent|who)\b/.test(text);
  if (aboutCompletions && wantsTop) {
    return plan("top_closer", compact({ from: range.from, to: range.to, match }));
  }
  if (aboutCompletions && agent && /\b(how many|count|number)\b/.test(text)) {
    return plan("agent_completed", { agent, from: range.from, to: range.to });
  }
  if (aboutCompletions && /\b(by agent|per agent|each agent)\b/.test(text)) {
    return plan("completions_by_agent", { from: range.from, to: range.to });
  }
  if (aboutCompletions && agent) return plan("agent_completed", { agent, from: range.from, to: range.to });
  return null;
}

/**
 * Accepts a model classification only when it names a catalog query and
 * only the parameters that query allows. Any SQL text is ignored and,
 * if a query id is missing, the classification is refused.
 */
export function parseModelRoute(raw: string, context: AskContext): AskPlan | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.queryId !== "string" || !QUERY_IDS.has(record.queryId)) return null;
  const queryId = record.queryId as AskQueryId;
  const allowed = new Set<string>(ASK_QUERIES[queryId].params);
  const source = record.params && typeof record.params === "object" && !Array.isArray(record.params)
    ? (record.params as Record<string, unknown>)
    : {};
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!allowed.has(key) || typeof value !== "string") continue;
    const cleaned = cleanParam(key, value, context);
    if (cleaned == null) return null;
    params[key] = cleaned;
  }
  if ((allowed.has("from") || allowed.has("to")) && (!params.from || !params.to)) {
    const range = detectRange("", context.now);
    params.from = params.from ?? range.from;
    params.to = params.to ?? range.to;
  }
  if (params.from && params.to && !rangeOk(params.from, params.to)) return null;
  return { queryId, params };
}

export function askExamples(): string[] {
  return [
    "Which agent closed the most bugs in November?",
    "What is blocked?",
    "Which issues are stale?",
    "How many issues did grok finish last week?",
  ];
}

export interface AskEvidence {
  label: string;
  detail: string;
  href: string | null;
}

export function describeTopCloser(
  params: Record<string, string>,
  rows: readonly { agentKey: string; count: number }[],
): string {
  const range = `${params.from ?? ""} to ${params.to ?? ""}`;
  const match = params.match ? ` matching “${params.match}”` : "";
  const leaders = rows.filter((row) => row.count > 0);
  const top = leaders[0];
  if (!top) return `No completed issues${match} from ${range}.`;
  const tied = leaders.filter((row) => row.count === top.count);
  const names = tied.map((row) => `${row.agentKey} (${row.count})`).join(", ");
  return tied.length > 1
    ? `${names} completed the most issues${match} from ${range}.`
    : `${top.agentKey} completed the most issues${match} from ${range}: ${top.count}.`;
}

export function describeCounts(label: string, rows: readonly { agentKey: string; count: number }[]): string {
  if (rows.length === 0) return `No ${label}.`;
  return rows.map((row) => `${row.agentKey} ${row.count}`).join(", ");
}

export function likeContains(word: string): string {
  const escaped = word.replace(/[\\%_]/g, (character) => `\\${character}`);
  return `%${escaped}%`;
}

function plan(queryId: AskQueryId, params: Record<string, string>): AskPlan {
  return { queryId, params };
}

function compact(values: Record<string, string | null | undefined>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value) result[key] = value;
  }
  return result;
}

function detectMatch(text: string): string | null {
  if (/\bbugs?\b/.test(text)) return "bug";
  if (/\bfeatures?\b/.test(text)) return "feature";
  return null;
}

function detectAgent(text: string, agents: readonly string[]): string | null {
  const explicit = text.match(/\bagent:([a-z0-9][a-z0-9_-]*)\b/);
  if (explicit?.[1]) return explicit[1];
  const sorted = [...new Set(agents.map((agent) => agent.trim().toLowerCase()).filter(Boolean))].sort(
    (left, right) => right.length - left.length,
  );
  for (const agent of sorted) {
    if (agent.length < 2) continue;
    const pattern = new RegExp(`\\b${escapeRegExp(agent)}\\b`);
    if (pattern.test(text)) return agent;
  }
  return null;
}

function detectProject(text: string, projects: readonly string[]): string | null {
  const sorted = [...new Set(projects.map((project) => project.trim()).filter((project) => project.length >= 3))].sort(
    (left, right) => right.length - left.length,
  );
  for (const project of sorted) {
    if (text.includes(project.toLowerCase())) return project;
  }
  return null;
}

function detectRange(text: string, now: Date): { from: string; to: string } {
  const month = detectMonth(text, now);
  if (month) return month;
  if (/\blast week\b/.test(text)) {
    const thisMonday = mondayOf(now);
    return { from: addDays(thisMonday, -7), to: thisMonday };
  }
  if (/\bthis week\b/.test(text)) {
    const thisMonday = mondayOf(now);
    return { from: thisMonday, to: addDays(thisMonday, 7) };
  }
  if (/\blast month\b/.test(text)) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
  }
  const today = now.toISOString().slice(0, 10);
  return { from: addDays(today, -30), to: addDays(today, 1) };
}

const MONTHS: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

function detectMonth(text: string, now: Date): { from: string; to: string } | null {
  const match = text.match(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b(?:\s+(\d{4}))?/,
  );
  if (!match?.[1]) return null;
  const month = MONTHS[match[1]];
  if (!month) return null;
  let year = match[2] ? Number(match[2]) : now.getUTCFullYear();
  if (!match[2] && month > now.getUTCMonth() + 1) year -= 1;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const to = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  return { from, to };
}

function cleanParam(key: string, value: string, context: AskContext): string | null {
  const trimmed = value.trim();
  if (key === "from" || key === "to") return isIsoDate(trimmed) ? trimmed : null;
  if (key === "agent") {
    const agent = trimmed.toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,40}$/.test(agent)) return null;
    if (context.agents.length > 0 && !context.agents.some((item) => item.toLowerCase() === agent)) return null;
    return agent;
  }
  if (key === "match") {
    const match = trimmed.toLowerCase();
    return /^[a-z0-9][a-z0-9 -]{0,40}$/.test(match) ? match : null;
  }
  if (key === "project") {
    if (trimmed.length < 1 || trimmed.length > 80) return null;
    if (context.projects.length > 0 && !context.projects.some((item) => item.toLowerCase() === trimmed.toLowerCase())) return null;
    const known = context.projects.find((item) => item.toLowerCase() === trimmed.toLowerCase());
    return known ?? trimmed;
  }
  return null;
}

function rangeOk(from: string, to: string): boolean {
  if (!isIsoDate(from) || !isIsoDate(to) || from >= to) return false;
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T00:00:00.000Z`);
  return end - start <= 400 * 24 * 60 * 60 * 1000;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
