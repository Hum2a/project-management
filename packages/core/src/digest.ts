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

export interface DigestAssembleInput {
  date: string;
  completed: DigestIssueRef[];
  created: DigestIssueRef[];
  events: DigestEventInput[];
  startedCandidates: DigestStartedCandidate[];
  comments: DigestCommentInput[];
  openInProgress: Array<{ agentKey: string | null; count: number }>;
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
  };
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

/** Items drawn under one agent. Counts above the list stay complete. */
export const DIGEST_ITEMS_PER_AGENT = 10;

/** Project rows before the rest collapse into a dashboard link. */
export const DIGEST_PROJECTS_SHOWN = 12;

/**
 * Gmail clips HTML at 102KB. Rendered mail stays under this, with room to spare.
 */
export const DIGEST_HTML_MAX_BYTES = 80 * 1024;

const TITLE_MAX = 80;
const PROJECT_NAME_MAX = 48;

function statsLine(model: DigestModel): string {
  const parts = [
    `${model.totals.completed} completed`,
    `${model.totals.created} created`,
    `${model.totals.started} moved to in progress`,
    `${model.totals.comments} comments`,
  ];
  if (model.totals.notable > 0) parts.push(`${model.totals.notable} other`);
  return parts.join(" · ");
}

function clip(value: string, max: number): string {
  const flat = value.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1)}…`;
}

function issueLabel(issue: DigestIssueRef): string {
  const ident = issue.identifier ?? "Issue";
  const title = clip(issue.title ?? "Untitled", TITLE_MAX);
  return `${ident} ${title}`;
}

function renderIssueHtml(issue: DigestIssueRef, detail: string | null): string {
  const href = issueHref(issue);
  const ident = esc(issue.identifier ?? "Issue");
  const title = esc(clip(issue.title ?? "Untitled", TITLE_MAX));
  const project = esc(clip(issue.projectName ?? "No project", PROJECT_NAME_MAX));
  const label = `<span style="font-family:${MONO};color:#5e6ad2;">${ident}</span> <span style="font-weight:600;">${title}</span>`;
  const linked = href ? `<a href="${esc(href)}" style="color:#202124;text-decoration:none;">${label}</a>` : label;
  const extra = detail ? ` <span style="color:#6b6f76;">${esc(clip(detail, 120))}</span>` : "";
  return `<div style="padding:6px 0;border-top:1px solid #ececef;font-size:14px;line-height:1.4;">${linked} <span style="color:#6b6f76;font-size:12px;">${project}</span>${extra}</div>`;
}

interface ListedItem {
  section: string;
  html: string;
  text: string;
}

function agentListedItems(agent: DigestAgentSection): ListedItem[] {
  const items: ListedItem[] = [];
  for (const issue of agent.completed) {
    items.push({ section: "Completed", html: renderIssueHtml(issue, null), text: textIssue(issue, null) });
  }
  for (const issue of agent.created) {
    items.push({ section: "Created", html: renderIssueHtml(issue, null), text: textIssue(issue, null) });
  }
  for (const issue of agent.started) {
    items.push({ section: "Moved to in progress", html: renderIssueHtml(issue, null), text: textIssue(issue, null) });
  }
  for (const comment of agent.comments) {
    const detail = comment.snippet ? `${comment.userName ?? "Someone"}: ${comment.snippet}` : comment.userName;
    items.push({ section: "Comments", html: renderIssueHtml(comment.issue, detail), text: textIssue(comment.issue, detail) });
  }
  for (const item of agent.notable) {
    items.push({ section: "Other", html: renderIssueHtml(item.issue, item.summary), text: textIssue(item.issue, item.summary) });
  }
  return items;
}

function agentCountLine(agent: DigestAgentSection): string {
  const parts = [`${agent.completed.length} done`];
  if (agent.created.length > 0) parts.push(`${agent.created.length} created`);
  if (agent.started.length > 0) parts.push(`${agent.started.length} started`);
  if (agent.comments.length > 0) parts.push(`${agent.comments.length} comments`);
  if (agent.notable.length > 0) parts.push(`${agent.notable.length} other`);
  parts.push(`${agent.openInProgress} open in progress`);
  return parts.join(" · ");
}

function moreHtml(hidden: number, href: string): string {
  if (hidden <= 0) return "";
  return `<div style="margin-top:10px;font-size:13px;line-height:1.4;"><a href="${esc(href)}" style="color:#5e6ad2;text-decoration:none;font-weight:600;">and ${hidden} more</a></div>`;
}

function moreText(hidden: number, href: string): string[] {
  if (hidden <= 0) return [];
  return [`  and ${hidden} more`, `  ${href}`];
}

function sectionTable(title: string, rows: string): string {
  if (!rows) return "";
  return `<div style="margin:14px 0 0;font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#6b6f76;">${esc(title)}</div>${rows}`;
}

function renderActiveHtml(model: DigestModel, itemLimit: number): string {
  const shownProjects = model.projects.slice(0, DIGEST_PROJECTS_SHOWN);
  const hiddenProjects = model.projects.length - shownProjects.length;
  const projectRows = shownProjects
    .map((project) => {
      const bits = [`${project.completed} done`, `${project.created} created`, `${project.started} started`];
      return `<tr><td style="padding:8px 0;border-top:1px solid #ececef;">
        <div style="font-size:14px;font-weight:600;color:#202124;">${esc(clip(project.name, PROJECT_NAME_MAX))}</div>
        <div style="margin-top:2px;font-size:12px;color:#6b6f76;">${esc(bits.join(" · "))}</div>
      </td></tr>`;
    })
    .join("");

  const agentBlocks = model.agents
    .map((agent) => {
      const name = agent.href
        ? `<a href="${esc(agent.href)}" style="color:#202124;text-decoration:none;font-weight:600;">${esc(agent.name)}</a>`
        : `<span style="font-weight:600;color:#202124;">${esc(agent.name)}</span>`;
      const items = agentListedItems(agent);
      const shown = items.slice(0, itemLimit);
      const hidden = items.length - shown.length;
      const moreHref = agent.href ?? model.dashboardUrl;
      const sections = ["Completed", "Created", "Moved to in progress", "Comments", "Other"]
        .map((title) => sectionTable(title, shown.filter((item) => item.section === title).map((item) => item.html).join("")))
        .join("");
      return `<div style="margin-top:16px;background:#ffffff;border:1px solid #e6e6e6;border-radius:12px;padding:16px 18px;">
          <div style="font-size:18px;line-height:1.3;">${name}</div>
          <div style="margin-top:4px;font-size:13px;color:#6b6f76;">${esc(agentCountLine(agent))}</div>
          ${sections}
          ${moreHtml(hidden, moreHref)}
        </div>`;
    })
    .join("");

  const quiet = model.quietAgents
    .map((agent) => {
      const href = agentDashboardUrl(agent.agentKey);
      const extra = agent.openInProgress > 0 ? ` (${agent.openInProgress} in progress)` : "";
      return `<a href="${esc(href)}" style="color:#5e6ad2;text-decoration:none;">${esc(agent.agentKey)}</a>${esc(extra)}`;
    })
    .join(", ");

  const openBits = model.openInProgress
    .map((row) => {
      const name = row.agentKey ?? "unassigned";
      const href = row.agentKey ? agentDashboardUrl(row.agentKey) : null;
      const label = href
        ? `<a href="${esc(href)}" style="color:#5e6ad2;text-decoration:none;">${esc(name)}</a>`
        : esc(name);
      return `${label} ${row.count}`;
    })
    .join(" · ");

  return emailDocument(model, statsLine(model), `
    ${card(`<div style="font-family:${FONT};font-size:13px;line-height:1.5;color:#6b6f76;">${esc(statsLine(model))}</div>
      ${projectRows ? `<div style="margin:16px 0 0;font-family:${FONT};font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#6b6f76;">Projects</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">${projectRows}</table>
      ${moreHtml(hiddenProjects, model.dashboardUrl)}` : ""}`)}
    ${agentBlocks}
    ${card(`<div style="font-family:${FONT};font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#6b6f76;">No activity</div>
      <div style="margin-top:6px;font-family:${FONT};font-size:14px;line-height:1.5;color:#202124;">${quiet || "Every tracked agent had something today."}</div>`)}
    ${card(`<div style="font-family:${FONT};font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#6b6f76;">Open in progress</div>
      <div style="margin-top:6px;font-family:${FONT};font-size:14px;line-height:1.5;color:#202124;">${openBits || "Nothing is in progress."}</div>`)}
  `);
}

function renderQuietHtml(model: DigestModel): string {
  const openBits = model.openInProgress
    .map((row) => {
      const name = row.agentKey ?? "unassigned";
      const href = row.agentKey ? agentDashboardUrl(row.agentKey) : null;
      const label = href ? `<a href="${esc(href)}" style="color:#5e6ad2;text-decoration:none;">${esc(name)}</a>` : esc(name);
      return `${label} ${row.count}`;
    })
    .join(" · ");
  return emailDocument(model, "Quiet day. No agent activity.", `
    ${card(`<div style="font-family:${FONT};font-size:18px;font-weight:600;color:#202124;">Quiet day</div>
      <div style="margin-top:8px;font-family:${FONT};font-size:14px;line-height:1.5;color:#6b6f76;">No issues were completed, created, moved to in progress, or commented on ${esc(formatDigestDateLong(model.date))}.</div>`)}
    ${card(`<div style="font-family:${FONT};font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#6b6f76;">Open in progress</div>
      <div style="margin-top:6px;font-family:${FONT};font-size:14px;line-height:1.5;color:#202124;">${openBits || "Nothing is in progress."}</div>`)}
  `);
}

function card(inner: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:16px;background:#ffffff;border:1px solid #e6e6e6;border-radius:12px;" bgcolor="#ffffff">
    <tr><td style="padding:16px 18px;font-family:${FONT};">${inner}</td></tr>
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
<title>${esc(model.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;">
<div style="display:none;max-height:0;overflow:hidden;color:#f3f4f6;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f4f6" style="width:100%;background:#f3f4f6;">
  <tr><td align="center" style="padding:24px 12px;">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;">
      <tr><td style="font-family:${FONT};padding:0 4px 4px;">
        <a href="${esc(model.dashboardUrl)}" style="color:#5e6ad2;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;text-decoration:none;font-weight:600;">Projects</a>
        <div style="margin-top:10px;font-size:22px;line-height:1.3;font-weight:600;color:#202124;">${esc(longDate)}</div>
        <div style="margin-top:4px;font-size:14px;color:#6b6f76;">London</div>
      </td></tr>
      <tr><td>${body}
        <div style="margin-top:18px;font-family:${FONT};font-size:14px;">
          <a href="${esc(model.dashboardUrl)}" style="color:#5e6ad2;text-decoration:none;font-weight:600;">Open the dashboard</a>
        </div>
        <div style="margin-top:8px;font-family:${FONT};font-size:12px;color:#8b8e96;line-height:1.4;">Agent report for the Europe/London day, sent around 22:00.</div>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

function utf8Size(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function renderDigestHtml(model: DigestModel): string {
  if (!model.hasActivity) return renderQuietHtml(model);
  let limit = DIGEST_ITEMS_PER_AGENT;
  let html = renderActiveHtml(model, limit);
  while (utf8Size(html) > DIGEST_HTML_MAX_BYTES && limit > 0) {
    limit -= 1;
    html = renderActiveHtml(model, limit);
  }
  return html;
}

function textIssue(issue: DigestIssueRef, detail: string | null): string {
  const href = issueHref(issue);
  const project = clip(issue.projectName ?? "No project", PROJECT_NAME_MAX);
  const lines = [`  ${issueLabel(issue)} · ${project}`];
  if (detail) lines.push(`    ${clip(detail, 160)}`);
  if (href) lines.push(`    ${href}`);
  return lines.join("\n");
}

export function renderDigestText(model: DigestModel): string {
  const longDate = formatDigestDateLong(model.date);
  if (!model.hasActivity) {
    const open = model.openInProgress.map((row) => `  ${row.agentKey ?? "unassigned"} ${row.count}`).join("\n");
    return [
      model.subject,
      "",
      "Quiet day",
      `No issues were completed, created, moved to in progress, or commented on ${longDate}.`,
      "",
      open ? `Open in progress\n${open}` : "Nothing is in progress.",
      "",
      model.dashboardUrl,
      "",
    ].join("\n");
  }

  const lines: string[] = [model.subject, "", statsLine(model), "", `Dashboard: ${model.dashboardUrl}`, ""];
  if (model.projects.length > 0) {
    lines.push("Projects");
    for (const project of model.projects.slice(0, DIGEST_PROJECTS_SHOWN)) {
      lines.push(`  ${clip(project.name, PROJECT_NAME_MAX)} — ${project.completed} done, ${project.created} created, ${project.started} started`);
    }
    if (model.projects.length > DIGEST_PROJECTS_SHOWN) {
      lines.push(`  and ${model.projects.length - DIGEST_PROJECTS_SHOWN} more`);
      lines.push(`  ${model.dashboardUrl}`);
    }
    lines.push("");
  }
  for (const agent of model.agents) {
    lines.push(`${agent.name} — ${agentCountLine(agent)}`);
    const moreHref = agent.href ?? model.dashboardUrl;
    if (agent.href) lines.push(agent.href);
    const items = agentListedItems(agent);
    const shown = items.slice(0, DIGEST_ITEMS_PER_AGENT);
    let section = "";
    for (const item of shown) {
      if (item.section !== section) {
        section = item.section;
        lines.push(`  ${section}`);
      }
      lines.push(item.text);
    }
    lines.push(...moreText(items.length - shown.length, moreHref));
    lines.push("");
  }
  const quiet = model.quietAgents
    .map((agent) => (agent.openInProgress > 0 ? `${agent.agentKey} (${agent.openInProgress} in progress)` : agent.agentKey))
    .join(", ");
  lines.push(`No activity: ${quiet}`);
  lines.push("");
  if (model.openInProgress.length > 0) {
    lines.push(`Open in progress: ${model.openInProgress.map((row) => `${row.agentKey ?? "unassigned"} ${row.count}`).join(", ")}`);
  } else {
    lines.push("Open in progress: none");
  }
  lines.push("");
  return lines.join("\n");
}
