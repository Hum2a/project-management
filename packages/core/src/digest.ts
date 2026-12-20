import { agentKeyFromName, isReviewState } from "./agents.ts";
import { asRecord, str } from "./json.ts";

/** Agents named by `agent:<name>` labels, in digest order. */
export const DIGEST_AGENTS = [
  "grok",
  "muse",
  "dot",
  "claude",
  "antigravity",
  "masterb8er",
  "bgr8m8",
  "lifesmart-junior",
  "adens-bot",
  "slopbot",
  "opencode",
  "tepig",
  "humza",
] as const;

export const DASHBOARD_URL = "https://projects.humza.website";

/** 21:00 UTC is 22:00 London during BST. 22:00 UTC is 22:00 London during GMT. */
export const DIGEST_CRONS = ["0 21 * * *", "0 22 * * *"] as const;

export const DIGEST_SENDING = "sending";
export const DIGEST_SENT = "sent";
export const DIGEST_FAILED = "failed";

/** A crashed claim can be taken over after this long. A fresh `sending` row cannot. */
export const DIGEST_CLAIM_STALE_MS = 10 * 60 * 1000;

const ZONE = "Europe/London";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export interface DigestConfig {
  DIGEST_ENABLED?: string;
  DIGEST_TO?: string;
  DIGEST_FROM?: string;
  RESEND_API_KEY?: string;
}

/** Null when the digest is allowed to send. Anything else is a reason to log and skip. */
export function digestSkipReason(env: DigestConfig): string | null {
  if (env.DIGEST_ENABLED !== "true") return "DIGEST_ENABLED is not true";
  if (!env.DIGEST_TO?.trim()) return "DIGEST_TO is not set";
  if (!env.DIGEST_FROM?.trim()) return "DIGEST_FROM is not set";
  if (!env.RESEND_API_KEY?.trim()) return "RESEND_API_KEY is not set";
  return null;
}

export function digestRecipients(value: string): string[] {
  return value.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
}

export function isLondonDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = dateParts(value);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day;
}

export function resolveDigestDate(
  value: unknown,
  now: Date,
): { ok: true; date: string } | { ok: false; error: string } {
  if (value == null || value === "") return { ok: true, date: londonCalendarDate(now) };
  if (typeof value !== "string" || !isLondonDateKey(value)) return { ok: false, error: "date must be YYYY-MM-DD" };
  return { ok: true, date: value };
}

/** Only a boolean true opts out of the once-per-day guard. */
export function digestForceFlag(value: unknown): boolean {
  return value === true;
}

interface WallClock {
  year: string;
  month: string;
  day: string;
  hour: number;
  minute: number;
  second: number;
}

function wallClock(instant: Date): WallClock {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const bag: Record<string, string> = {};
  for (const part of fmt.formatToParts(instant)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  let hour = Number(bag.hour);
  if (!Number.isFinite(hour) || hour === 24) hour = 0;
  return {
    year: bag.year ?? "0000",
    month: bag.month ?? "01",
    day: bag.day ?? "01",
    hour,
    minute: Number(bag.minute) || 0,
    second: Number(bag.second) || 0,
  };
}

/** Minutes east of UTC for Europe/London at this instant. BST is 60, GMT is 0. */
function londonOffsetMinutes(instant: Date): number {
  const wall = wallClock(instant);
  const asUtc = Date.UTC(Number(wall.year), Number(wall.month) - 1, Number(wall.day), wall.hour, wall.minute, wall.second);
  return Math.round((asUtc - instant.getTime()) / 60_000);
}

function dateParts(dateKey: string): [number, number, number] {
  const [year, month, day] = dateKey.split("-").map(Number);
  if (year == null || month == null || day == null) throw new Error("date must be YYYY-MM-DD");
  return [year, month, day];
}

function addCalendarDays(dateKey: string, days: number): string {
  const [year, month, day] = dateParts(dateKey);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  const y = String(shifted.getUTCFullYear()).padStart(4, "0");
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** UTC instant of 00:00 Europe/London. DST days are 23 or 25 hours, not 24. */
function zonedMidnight(dateKey: string): Date {
  const [year, month, day] = dateParts(dateKey);
  const guess = Date.UTC(year, month - 1, day, 0, 0, 0);
  const offset = londonOffsetMinutes(new Date(guess));
  let utc = guess - offset * 60_000;
  const corrected = londonOffsetMinutes(new Date(utc));
  if (corrected !== offset) utc = guess - corrected * 60_000;
  return new Date(utc);
}

export function londonCalendarDate(instant: Date): string {
  const wall = wallClock(instant);
  return `${wall.year.padStart(4, "0")}-${wall.month.padStart(2, "0")}-${wall.day.padStart(2, "0")}`;
}

export function londonHour(instant: Date): number {
  return wallClock(instant).hour;
}

/** Start of the London day `days` before `dateKey`, and the start of `dateKey`. */
export function londonTrailingStart(dateKey: string, days: number): string {
  return londonDayBounds(addCalendarDays(dateKey, -days)).start;
}

export function londonDayBounds(dateKey: string): { start: string; end: string } {
  if (!isLondonDateKey(dateKey)) throw new Error("date must be YYYY-MM-DD");
  return {
    start: zonedMidnight(dateKey).toISOString(),
    end: zonedMidnight(addCalendarDays(dateKey, 1)).toISOString(),
  };
}

/**
 * Send during the 22:00 Europe/London hour only. The 21:00 and 22:00 UTC crons
 * each hit that hour in one of BST or GMT. The quarter-hour cron retries a
 * failure until 23:00 London. The claim row stops a second success.
 */
export function shouldSendDigestCron(now: Date): boolean {
  return londonHour(now) === 22;
}

export function formatDigestDate(dateKey: string): string {
  const [year, month, day] = dateParts(dateKey);
  const instant = new Date(Date.UTC(year, month - 1, day));
  const weekday = WEEKDAYS[instant.getUTCDay()] ?? "Sun";
  const monthName = MONTHS[month - 1] ?? "Jan";
  return `${weekday} ${day} ${monthName}`;
}

function formatDigestDateLong(dateKey: string): string {
  const [year, month, day] = dateParts(dateKey);
  const instant = new Date(Date.UTC(year, month - 1, day));
  const weekday = WEEKDAYS_LONG[instant.getUTCDay()] ?? "Sunday";
  const monthName = MONTHS_LONG[month - 1] ?? "January";
  return `${weekday} ${day} ${monthName}`;
}

export interface DigestSendRow {
  status: string;
  sentAt?: string | null;
}

/**
 * Claim the day's row before sending. A missing row, a recorded failure, or a
 * `sending` row older than 10 minutes can be claimed. A success cannot, unless
 * force is explicitly true. A fresh `sending` row belongs to an overlapping cron.
 */
export function canClaimDigestSend(existing: DigestSendRow | null, force: boolean, now = new Date()): boolean {
  if (force) return true;
  if (!existing) return true;
  if (existing.status === DIGEST_FAILED) return true;
  if (existing.status !== DIGEST_SENDING || !existing.sentAt) return false;
  const claimedAt = Date.parse(existing.sentAt);
  return Number.isFinite(claimedAt) && now.getTime() - claimedAt >= DIGEST_CLAIM_STALE_MS;
}

export interface DigestIssueRef {
  id: string;
  identifier: string | null;
  title: string | null;
  url: string | null;
  projectName: string | null;
  agentKey: string | null;
}

export interface DigestCommentInput {
  id: string;
  issue: DigestIssueRef;
  userName: string | null;
  body: string | null;
  createdAt: string;
}

export interface DigestEventInput {
  id: string;
  eventType: string;
  occurredAt: string;
  payload: unknown;
  issue: DigestIssueRef;
}

export interface DigestStartedCandidate extends DigestIssueRef {
  stateType: string | null;
  stateName: string | null;
}

export interface DigestCall {
  issue: DigestIssueRef;
  reason: string;
}

/** Per-day averages for the seven London days before this report. */
export interface DigestBaseline {
  done: number;
  opened: number;
  pullsMerged: number;
}

export interface DigestGlance {
  done: number;
  inProgress: number;
  opened: number;
  pullsMerged: number;
  deltas: {
    done: number | null;
    opened: number | null;
    pullsMerged: number | null;
  };
}

export interface DigestSummary {
  text: string;
  source: "template" | "ai";
}

export interface DigestAssembleInput {
  date: string;
  completed: DigestIssueRef[];
  created: DigestIssueRef[];
  events: DigestEventInput[];
  startedCandidates: DigestStartedCandidate[];
  comments: DigestCommentInput[];
  openInProgress: Array<{ agentKey: string | null; count: number }>;
  pullsMerged?: number;
  baseline?: DigestBaseline;
  needsCall?: DigestCall[];
  summary?: DigestSummary;
}

export interface DigestNotable {
  id: string;
  issue: DigestIssueRef;
  summary: string;
}

export interface DigestCommentView {
  id: string;
  issue: DigestIssueRef;
  userName: string | null;
  snippet: string;
}

export interface DigestAgentSection {
  agentKey: string | null;
  name: string;
  href: string | null;
  openInProgress: number;
  completed: DigestIssueRef[];
  created: DigestIssueRef[];
  started: DigestIssueRef[];
  comments: DigestCommentView[];
  notable: DigestNotable[];
}

export interface DigestProjectRow {
  name: string;
  completed: number;
  created: number;
  started: number;
}

export interface DigestModel {
  date: string;
  subject: string;
  hasActivity: boolean;
  dashboardUrl: string;
  totals: {
    completed: number;
    created: number;
    started: number;
    comments: number;
    notable: number;
    completingAgents: number;
  };
  projects: DigestProjectRow[];
  agents: DigestAgentSection[];
  quietAgents: Array<{ agentKey: string; openInProgress: number }>;
  openInProgress: Array<{ agentKey: string | null; count: number }>;
  glance: DigestGlance;
  needsCall: DigestCall[];
  summary: DigestSummary;
}

function normalizeAgent(agentKey: string | null | undefined): string | null {
  if (!agentKey) return null;
  const key = agentKeyFromName(agentKey).trim();
  return key.length > 0 ? key : null;
}

function normalizeIssue(issue: DigestIssueRef): DigestIssueRef {
  return {
    ...issue,
    agentKey: normalizeAgent(issue.agentKey),
    identifier: issue.identifier?.trim() || null,
    title: issue.title?.trim() || null,
    projectName: issue.projectName?.trim() || null,
    url: issue.url?.trim() || null,
  };
}

function issueHref(issue: DigestIssueRef): string | null {
  if (issue.url) return issue.url;
  if (issue.identifier) return `https://linear.app/issue/${encodeURIComponent(issue.identifier)}`;
  return null;
}

export function agentDashboardUrl(agentKey: string): string {
  return `${DASHBOARD_URL}/agents/${encodeURIComponent(agentKey)}`;
}

function isInProgress(type: string | null, name: string | null): boolean {
  return type === "started" && !isReviewState(name, type);
}

function isReview(type: string | null, name: string | null): boolean {
  return type === "started" && isReviewState(name, type);
}

function classifyEvent(event: DigestEventInput): { bucket: "started" } | { bucket: "notable"; summary: string } | null {
  if (event.eventType === "agent_changed") {
    const payload = asRecord(event.payload);
    const from = str(payload?.from) ?? "unassigned";
    const to = str(payload?.to) ?? "unassigned";
    return { bucket: "notable", summary: `Reassigned from ${from} to ${to}` };
  }
  if (event.eventType === "archived") return { bucket: "notable", summary: "Archived" };
  if (event.eventType === "unarchived") return { bucket: "notable", summary: "Restored from archive" };
  if (event.eventType === "deleted") return { bucket: "notable", summary: "Deleted" };
  if (event.eventType === "restored") return { bucket: "notable", summary: "Restored" };
  if (event.eventType !== "state_changed") return null;

  const payload = asRecord(event.payload);
  const from = asRecord(payload?.from);
  const to = asRecord(payload?.to);
  const fromType = str(from?.type);
  const fromName = str(from?.name);
  const toType = str(to?.type);
  const toName = str(to?.name);

  if (isInProgress(toType, toName) && !isInProgress(fromType, fromName)) return { bucket: "started" };
  if (toType === "canceled" && fromType !== "canceled") {
    return { bucket: "notable", summary: toName ? `Canceled (${toName})` : "Canceled" };
  }
  if (isReview(toType, toName) && !isReview(fromType, fromName)) {
    return { bucket: "notable", summary: toName ? `Moved to ${toName}` : "Moved to review" };
  }
  return null;
}

function snippet(body: string | null): string {
  const flat = (body ?? "").replace(/\s+/g, " ").trim();
  if (flat.length <= 140) return flat;
  return `${flat.slice(0, 139)}…`;
}

function compareIssues(left: DigestIssueRef, right: DigestIssueRef): number {
  const ident = (left.identifier ?? "\uffff").localeCompare(right.identifier ?? "\uffff", undefined, { numeric: true });
  if (ident !== 0) return ident;
  return (left.title ?? "").localeCompare(right.title ?? "");
}

function dedupeIssues(issues: DigestIssueRef[]): DigestIssueRef[] {
  const seen = new Set<string>();
  const result: DigestIssueRef[] = [];
  for (const issue of issues) {
    if (seen.has(issue.id)) continue;
    seen.add(issue.id);
    result.push(issue);
  }
  result.sort(compareIssues);
  return result;
}

function agentSortKey(agentKey: string | null): number {
  if (!agentKey) return DIGEST_AGENTS.length + 1;
  const index = DIGEST_AGENTS.indexOf(agentKey as (typeof DIGEST_AGENTS)[number]);
  return index === -1 ? DIGEST_AGENTS.length : index;
}

function subjectFor(date: string, hasActivity: boolean, completed: number, completingAgents: number): string {
  const label = formatDigestDate(date);
  if (!hasActivity) return `Agent report: ${label} — quiet day`;
  const agentWord = completingAgents === 1 ? "agent" : "agents";
  return `Agent report: ${label} — ${completed} done across ${completingAgents} ${agentWord}`;
}

export function assembleDigest(input: DigestAssembleInput): DigestModel {
  const completed = dedupeIssues(input.completed.map(normalizeIssue));
  const created = dedupeIssues(input.created.map(normalizeIssue));
  const started: DigestIssueRef[] = [];
  const notable: DigestNotable[] = [];
  const startedIds = new Set<string>();
  const stateChangedIssueIds = new Set<string>();

  const events = input.events.slice().sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id));
  for (const event of events) {
    const issue = normalizeIssue(event.issue);
    if (event.eventType === "state_changed") stateChangedIssueIds.add(issue.id);
    const classified = classifyEvent({ ...event, issue });
    if (!classified) continue;
    if (classified.bucket === "started") {
      if (startedIds.has(issue.id)) continue;
      startedIds.add(issue.id);
      started.push(issue);
      continue;
    }
    notable.push({ id: event.id, issue, summary: classified.summary });
  }

  for (const candidate of input.startedCandidates) {
    const issue = normalizeIssue(candidate);
    if (startedIds.has(issue.id) || stateChangedIssueIds.has(issue.id)) continue;
    const finished = candidate.stateType === "completed" || candidate.stateType === "canceled";
    if (!isInProgress(candidate.stateType, candidate.stateName) && !finished) continue;
    startedIds.add(issue.id);
    started.push(issue);
  }
  started.sort(compareIssues);

  const comments: DigestCommentView[] = [];
  const seenComments = new Set<string>();
  for (const comment of input.comments) {
    if (seenComments.has(comment.id)) continue;
    seenComments.add(comment.id);
    comments.push({
      id: comment.id,
      issue: normalizeIssue(comment.issue),
      userName: comment.userName?.trim() || null,
      snippet: snippet(comment.body),
    });
  }
  comments.sort((left, right) => compareIssues(left.issue, right.issue));

  const open = new Map<string | null, number>();
  for (const row of input.openInProgress) {
    const key = normalizeAgent(row.agentKey);
    open.set(key, (open.get(key) ?? 0) + row.count);
  }

  const byAgent = new Map<string | null, DigestAgentSection>();
  const section = (agentKey: string | null): DigestAgentSection => {
    const existing = byAgent.get(agentKey);
    if (existing) return existing;
    const createdSection: DigestAgentSection = {
      agentKey,
      name: agentKey ?? "Unassigned",
      href: agentKey ? agentDashboardUrl(agentKey) : null,
      openInProgress: open.get(agentKey) ?? 0,
      completed: [],
      created: [],
      started: [],
      comments: [],
      notable: [],
    };
    byAgent.set(agentKey, createdSection);
    return createdSection;
  };

  for (const issue of completed) section(issue.agentKey).completed.push(issue);
  for (const issue of created) section(issue.agentKey).created.push(issue);
  for (const issue of started) section(issue.agentKey).started.push(issue);
  for (const comment of comments) section(comment.issue.agentKey).comments.push(comment);
  for (const item of notable) section(item.issue.agentKey).notable.push(item);

  const agents = [...byAgent.values()].filter((item) => itemHasActivity(item));
  agents.sort((left, right) => agentSortKey(left.agentKey) - agentSortKey(right.agentKey) || left.name.localeCompare(right.name));

  const activeKeys = new Set(agents.map((item) => item.agentKey));
  const quietAgents = DIGEST_AGENTS.filter((key) => !activeKeys.has(key)).map((agentKey) => ({
    agentKey,
    openInProgress: open.get(agentKey) ?? 0,
  }));

  const projects = projectBreakdown(completed, created, started);
  const completingAgents = new Set(completed.map((issue) => issue.agentKey ?? "")).size;
  const totals = {
    completed: completed.length,
    created: created.length,
    started: started.length,
    comments: comments.length,
    notable: notable.length,
    completingAgents,
  };
  const hasActivity = totals.completed + totals.created + totals.started + totals.comments + totals.notable > 0;
  const inProgress = [...open.values()].reduce((sum, count) => sum + count, 0);
  const glance = buildGlance(totals.completed, totals.created, inProgress, input.pullsMerged ?? 0, input.baseline);
  const needsCall = dedupeCalls(input.needsCall ?? []);
  const leader = [...agents].sort((left, right) => right.completed.length - left.completed.length || left.name.localeCompare(right.name))[0];
  const summary = input.summary ?? {
    text: digestTemplateSummary({
      hasActivity,
      glance,
      needsCall: needsCall.length,
      leaderName: leader && leader.completed.length > 0 ? leader.name : null,
      leaderDone: leader?.completed.length ?? 0,
    }),
    source: "template" as const,
  };
  const openInProgress = [...open.entries()]
    .filter(([, count]) => count > 0)
    .map(([agentKey, count]) => ({ agentKey, count }))
    .sort((left, right) => agentSortKey(left.agentKey) - agentSortKey(right.agentKey) || (left.agentKey ?? "").localeCompare(right.agentKey ?? ""));

  return {
    date: input.date,
    subject: subjectFor(input.date, hasActivity, totals.completed, totals.completingAgents),
    hasActivity,
    dashboardUrl: DASHBOARD_URL,
    totals,
    projects,
    agents,
    quietAgents,
    openInProgress,
    glance,
    needsCall,
    summary,
  };
}

function dedupeCalls(calls: readonly DigestCall[]): DigestCall[] {
  const seen = new Set<string>();
  const result: DigestCall[] = [];
  for (const call of calls) {
    const issue = normalizeIssue(call.issue);
    if (seen.has(issue.id)) continue;
    seen.add(issue.id);
    result.push({ issue, reason: call.reason.trim() || "Needs a decision" });
  }
  return result;
}

function averageDelta(today: number, average: number | undefined): number | null {
  if (average == null || !Number.isFinite(average)) return null;
  return Math.round((today - average) * 10) / 10;
}

function buildGlance(done: number, opened: number, inProgress: number, pullsMerged: number, baseline: DigestBaseline | undefined): DigestGlance {
  return {
    done,
    inProgress,
    opened,
    pullsMerged,
    deltas: {
      done: averageDelta(done, baseline?.done),
      opened: averageDelta(opened, baseline?.opened),
      pullsMerged: averageDelta(pullsMerged, baseline?.pullsMerged),
    },
  };
}

export function digestTemplateSummary(input: {
  hasActivity: boolean;
  glance: DigestGlance;
  needsCall: number;
  leaderName: string | null;
  leaderDone: number;
}): string {
  const { glance } = input;
  if (!input.hasActivity) {
    const progress = glance.inProgress === 1 ? "1 issue is still in progress." : `${glance.inProgress} issues are still in progress.`;
    return `Nothing finished or opened today. ${progress}`;
  }
  const first = `${glance.done} finished and ${glance.opened} opened, with ${glance.inProgress} in progress.`;
  if (input.leaderName && input.leaderDone > 0 && input.needsCall > 0) {
    const call = input.needsCall === 1 ? "1 needs your call" : `${input.needsCall} need your call`;
    return `${first} ${input.leaderName} led with ${input.leaderDone} done, and ${call}.`;
  }
  if (input.leaderName && input.leaderDone > 0) return `${first} ${input.leaderName} led with ${input.leaderDone} done.`;
  if (input.needsCall > 0) {
    const call = input.needsCall === 1 ? "1 issue needs your call." : `${input.needsCall} issues need your call.`;
    return `${first} ${call}`;
  }
  return first;
}

/** An AI sentence is usable when every number in it already appears in the facts. */
export function summaryIsGrounded(text: string, facts: Record<string, number | string | null>): boolean {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length < 8 || clean.length > 360) return false;
  const sentences = clean.split(/[.!?]+/).map((part) => part.trim()).filter(Boolean);
  if (sentences.length < 1 || sentences.length > 2) return false;
  if (/```|\b(select|insert|update|delete|drop)\b/i.test(clean)) return false;
  const allowed = new Set(JSON.stringify(facts).match(/\d+/g) ?? []);
  return (clean.match(/\d+/g) ?? []).every((number) => allowed.has(number));
}

function itemHasActivity(section: DigestAgentSection): boolean {
  return (
    section.completed.length +
      section.created.length +
      section.started.length +
      section.comments.length +
      section.notable.length >
    0
  );
}

function projectBreakdown(completed: DigestIssueRef[], created: DigestIssueRef[], started: DigestIssueRef[]): DigestProjectRow[] {
  const rows = new Map<string, DigestProjectRow>();
  const bump = (issue: DigestIssueRef, field: "completed" | "created" | "started") => {
    const name = issue.projectName ?? "No project";
    const row = rows.get(name) ?? { name, completed: 0, created: 0, started: 0 };
    row[field] += 1;
    rows.set(name, row);
  };
  for (const issue of completed) bump(issue, "completed");
  for (const issue of created) bump(issue, "created");
  for (const issue of started) bump(issue, "started");
  return [...rows.values()].sort(
    (left, right) =>
      right.completed - left.completed ||
      right.created - left.created ||
      right.started - left.started ||
      left.name.localeCompare(right.name),
  );
}

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

/** Highlights listed under an agent. The rest collapse into “+N more”. */
export const DIGEST_HIGHLIGHTS = 3;

/** Gmail clips at 102KB. Rendered HTML stays under this. */
export const DIGEST_HTML_MAX_BYTES = 80 * 1024;

const CALLS_SHOWN = 5;
const TITLE_MAX = 72;

const AGENT_DOTS: Record<string, string> = {
  grok: "#4c8dff",
  muse: "#c084fc",
  dot: "#e0b341",
  claude: "#e08a4f",
  antigravity: "#3db7d6",
  masterb8er: "#e06a4f",
  bgr8m8: "#3dae6a",
  "lifesmart-junior": "#3dbea0",
  "adens-bot": "#9a7de0",
  slopbot: "#c47a5a",
  opencode: "#6a93d6",
  tepig: "#e05a3a",
  humza: "#8b93a7",
};

const DOT_FALLBACK = ["#5e6ad2", "#4c8dff", "#3dae6a", "#e08a4f", "#c084fc", "#3db7d6", "#e0b341"];

function clip(value: string, max: number): string {
  const flat = value.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1)}…`;
}

function dotColor(agentKey: string | null): string {
  if (!agentKey) return "#8b93a7";
  const known = AGENT_DOTS[agentKey.toLowerCase()];
  if (known) return known;
  let hash = 0;
  for (const char of agentKey) hash = (hash + char.charCodeAt(0)) % DOT_FALLBACK.length;
  return DOT_FALLBACK[hash] ?? "#5e6ad2";
}

function formatDelta(delta: number | null): string | null {
  if (delta == null) return null;
  if (delta === 0) return "same as avg";
  const rounded = Math.round(delta * 10) / 10;
  const body = Number.isInteger(rounded) ? String(Math.abs(rounded)) : Math.abs(rounded).toFixed(1);
  return `${rounded > 0 ? "+" : "−"}${body} vs avg`;
}

interface BoardRow {
  name: string;
  agentKey: string | null;
  href: string | null;
  color: string;
  done: number;
  inProgress: number;
  highlights: DigestIssueRef[];
  hidden: number;
}

function boardRows(model: DigestModel): BoardRow[] {
  const rows = new Map<string, BoardRow>();
  const keyOf = (agentKey: string | null) => agentKey ?? "";
  const ensure = (agentKey: string | null, name: string, href: string | null, inProgress: number): BoardRow => {
    const key = keyOf(agentKey);
    const existing = rows.get(key);
    if (existing) {
      existing.inProgress = Math.max(existing.inProgress, inProgress);
      return existing;
    }
    const row: BoardRow = {
      name,
      agentKey,
      href,
      color: dotColor(agentKey),
      done: 0,
      inProgress,
      highlights: [],
      hidden: 0,
    };
    rows.set(key, row);
    return row;
  };
  for (const agent of model.agents) {
    const pool = dedupeIssues([...agent.completed, ...agent.started, ...agent.created]);
    const row = ensure(agent.agentKey, agent.name, agent.href, agent.openInProgress);
    row.done = agent.completed.length;
    row.highlights = pool.slice(0, DIGEST_HIGHLIGHTS);
    row.hidden = Math.max(0, pool.length - row.highlights.length);
  }
  for (const open of model.openInProgress) {
    if (open.count <= 0) continue;
    ensure(open.agentKey, open.agentKey ?? "Unassigned", open.agentKey ? agentDashboardUrl(open.agentKey) : null, open.count);
  }
  return [...rows.values()]
    .filter((row) => row.done > 0 || row.inProgress > 0 || row.highlights.length > 0)
    .sort((left, right) => right.done - left.done || right.inProgress - left.inProgress || left.name.localeCompare(right.name));
}

function bar(done: number, maxDone: number): string {
  const width = maxDone <= 0 || done <= 0 ? 0 : Math.max(6, Math.round((64 * done) / maxDone));
  const rest = 64 - width;
  const filled = width > 0
    ? `<td width="${width}" bgcolor="#5e6ad2" style="width:${width}px;height:8px;background-color:#5e6ad2;font-size:1px;line-height:8px;">&nbsp;</td>`
    : "";
  const empty = rest > 0
    ? `<td width="${rest}" bgcolor="#e6e6e6" style="width:${rest}px;height:8px;background-color:#e6e6e6;font-size:1px;line-height:8px;">&nbsp;</td>`
    : "";
  return `<table role="presentation" width="64" cellpadding="0" cellspacing="0" border="0" style="width:64px;border-collapse:collapse;"><tr>${filled}${empty}</tr></table>`;
}

function statTile(label: string, value: number, delta: number | null): string {
  const deltaText = formatDelta(delta);
  const deltaColor = delta == null || delta === 0 ? "#6b6f76" : delta > 0 ? "#1f7a4d" : "#9a3412";
  const deltaHtml = deltaText
    ? `<div style="margin-top:4px;font-size:12px;line-height:1.3;color:${deltaColor};">${esc(deltaText)}</div>`
    : "";
  return `<td width="50%" bgcolor="#ffffff" style="width:50%;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:10px;padding:12px 12px 14px;vertical-align:top;">
    <div style="font-size:12px;line-height:1.3;color:#6b6f76;">${esc(label)}</div>
    <div style="margin-top:4px;font-size:28px;line-height:1.1;font-weight:650;color:#18181b;">${value}</div>
    ${deltaHtml}
  </td>`;
}

function issueLine(issue: DigestIssueRef): string {
  const href = issueHref(issue);
  const ident = esc(issue.identifier ?? "Issue");
  const title = esc(clip(issue.title ?? "Untitled", TITLE_MAX));
  const label = `<span style="font-family:${MONO};font-size:12px;color:#5e6ad2;">${ident}</span> <span style="color:#18181b;">${title}</span>`;
  const linked = href
    ? `<a href="${esc(href)}" style="color:#18181b;text-decoration:none;">${label}</a>`
    : label;
  return `<div style="padding:7px 0 0;font-size:14px;line-height:1.4;">${linked}</div>`;
}

function moreLink(hidden: number, href: string): string {
  if (hidden <= 0) return "";
  return `<div style="padding-top:6px;font-size:13px;line-height:1.4;"><a href="${esc(href)}" style="color:#5e6ad2;font-weight:600;text-decoration:none;">+${hidden} more</a></div>`;
}

function renderActiveHtml(model: DigestModel): string {
  const board = boardRows(model);
  const maxDone = board.reduce((max, row) => Math.max(max, row.done), 0);
  const calls = model.needsCall.slice(0, CALLS_SHOWN);
  const hiddenCalls = model.needsCall.length - calls.length;
  const callBlock = calls.length === 0 ? "" : card(`
    <div style="font-size:13px;font-weight:650;letter-spacing:0.02em;color:#9a3412;">Needs your call</div>
    ${calls.map((call) => `<div style="padding-top:8px;font-size:14px;line-height:1.4;">
      ${issueLine(call.issue).replace('padding:7px 0 0;', 'padding:0;')}
      <div style="font-size:12px;color:#6b6f76;">${esc(call.reason)}</div>
    </div>`).join("")}
    ${moreLink(hiddenCalls, model.dashboardUrl)}
  `);
  const rows = board.map((row) => {
    const name = row.href
      ? `<a href="${esc(row.href)}" style="color:#18181b;font-weight:600;text-decoration:none;">${esc(row.name)}</a>`
      : `<span style="color:#18181b;font-weight:600;">${esc(row.name)}</span>`;
    const moreHref = row.href ?? model.dashboardUrl;
    return `<tr>
      <td width="16" valign="middle" style="width:16px;padding:8px 8px 8px 0;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td width="10" height="10" bgcolor="${row.color}" style="width:10px;height:10px;background-color:${row.color};border-radius:5px;font-size:1px;line-height:10px;">&nbsp;</td>
        </tr></table>
      </td>
      <td valign="middle" style="padding:8px 8px 8px 0;font-size:14px;line-height:1.3;">${name}</td>
      <td width="92" valign="middle" align="right" style="width:92px;padding:8px 8px 8px 0;font-size:12px;line-height:1.3;color:#6b6f76;white-space:nowrap;">${row.done} done · ${row.inProgress} now</td>
      <td width="64" valign="middle" style="width:64px;padding:8px 0;">${bar(row.done, maxDone)}</td>
    </tr>
    ${row.highlights.length || row.hidden ? `<tr><td></td><td colspan="3" style="padding:0 0 8px;">${row.highlights.map(issueLine).join("")}${moreLink(row.hidden, moreHref)}</td></tr>` : ""}`;
  }).join("");
  const boardBlock = rows
    ? card(`<div style="font-size:13px;font-weight:650;color:#18181b;">Agents</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:4px;">${rows}</table>`)
    : "";
  const summaryLabel = model.summary.source === "ai"
    ? `<div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;font-weight:650;color:#5e6ad2;">AI summary</div>`
    : "";
  return emailDocument(model, model.summary.text, `
    ${statGrid(model)}
    ${card(`${summaryLabel}<div style="font-size:15px;line-height:1.45;color:#18181b;${summaryLabel ? "margin-top:6px;" : ""}">${esc(model.summary.text)}</div>`)}
    ${callBlock}
    ${boardBlock}
    ${reportButton(model.dashboardUrl)}
  `);
}

function statGrid(model: DigestModel): string {
  const gap = `<td width="8" style="width:8px;font-size:1px;line-height:1px;">&nbsp;</td>`;
  const rowGap = `<tr><td colspan="3" height="8" style="height:8px;font-size:1px;line-height:8px;">&nbsp;</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:16px;">
    <tr>
      ${statTile("Done today", model.glance.done, model.glance.deltas.done)}
      ${gap}
      ${statTile("In progress", model.glance.inProgress, null)}
    </tr>
    ${rowGap}
    <tr>
      ${statTile("Opened", model.glance.opened, model.glance.deltas.opened)}
      ${gap}
      ${statTile("PRs merged", model.glance.pullsMerged, model.glance.deltas.pullsMerged)}
    </tr>
  </table>`;
}

function reportButton(href: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px;"><tr>
    <td bgcolor="#5e6ad2" style="background-color:#5e6ad2;border-radius:8px;">
      <a href="${esc(href)}" style="display:inline-block;padding:12px 18px;font-size:14px;line-height:1.2;font-weight:650;color:#ffffff;text-decoration:none;">Open full report</a>
    </td>
  </tr></table>`;
}

function renderQuietHtml(model: DigestModel): string {
  return renderActiveHtml(model);
}

function card(inner: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;margin-top:12px;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:12px;">
    <tr><td style="padding:14px 16px;font-family:${FONT};color:#18181b;">${inner}</td></tr>
  </table>`;
}

function emailDocument(model: DigestModel, preheader: string, body: string): string {
  const longDate = formatDigestDateLong(model.date);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(model.subject)}</title>
</head>
<body bgcolor="#f4f4f5" style="margin:0;padding:0;background-color:#f4f4f5;color:#18181b;">
<div style="display:none;max-height:0;overflow:hidden;color:#f4f4f5;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f4f5" style="width:100%;background-color:#f4f4f5;">
  <tr><td align="center" style="padding:20px 12px;">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;">
      <tr><td style="font-family:${FONT};color:#18181b;padding:0 2px 2px;">
        <a href="${esc(model.dashboardUrl)}" style="color:#5e6ad2;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;text-decoration:none;font-weight:650;">Projects</a>
        <div style="margin-top:8px;font-size:22px;line-height:1.25;font-weight:650;color:#18181b;">${esc(longDate)}</div>
      </td></tr>
      <tr><td>${body}</td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

export function renderDigestHtml(model: DigestModel): string {
  return model.hasActivity ? renderActiveHtml(model) : renderQuietHtml(model);
}

function textIssue(issue: DigestIssueRef): string {
  const href = issueHref(issue);
  const title = clip(issue.title ?? "Untitled", TITLE_MAX);
  const lines = [`  ${issue.identifier ?? "Issue"} ${title}`];
  if (href) lines.push(`  ${href}`);
  return lines.join("\n");
}

export function renderDigestText(model: DigestModel): string {
  const longDate = formatDigestDateLong(model.date);
  const lines: string[] = [
    model.subject,
    longDate,
    "",
    model.summary.source === "ai" ? "AI summary" : "Summary",
    model.summary.text,
    "",
    `Done today: ${model.glance.done}${formatDelta(model.glance.deltas.done) ? ` (${formatDelta(model.glance.deltas.done)})` : ""}`,
    `In progress: ${model.glance.inProgress}`,
    `Opened: ${model.glance.opened}${formatDelta(model.glance.deltas.opened) ? ` (${formatDelta(model.glance.deltas.opened)})` : ""}`,
    `PRs merged: ${model.glance.pullsMerged}${formatDelta(model.glance.deltas.pullsMerged) ? ` (${formatDelta(model.glance.deltas.pullsMerged)})` : ""}`,
    "",
  ];
  if (model.needsCall.length > 0) {
    lines.push("Needs your call");
    for (const call of model.needsCall.slice(0, CALLS_SHOWN)) {
      lines.push(textIssue(call.issue));
      lines.push(`  ${call.reason}`);
    }
    if (model.needsCall.length > CALLS_SHOWN) {
      lines.push(`  +${model.needsCall.length - CALLS_SHOWN} more`);
      lines.push(`  ${model.dashboardUrl}`);
    }
    lines.push("");
  }
  const board = boardRows(model);
  if (board.length === 0) lines.push("No agent activity.");
  for (const row of board) {
    lines.push(`${row.name} — ${row.done} done, ${row.inProgress} in progress`);
    if (row.href) lines.push(row.href);
    for (const issue of row.highlights) lines.push(textIssue(issue));
    if (row.hidden > 0) {
      lines.push(`  +${row.hidden} more`);
      lines.push(`  ${row.href ?? model.dashboardUrl}`);
    }
    lines.push("");
  }
  lines.push("Open full report");
  lines.push(model.dashboardUrl);
  lines.push("");
  return lines.join("\n");
}
