/**
 * Calendar, series, campaigns and templates (PRJ-1842, epic PRJ-1834).
 *
 * Planning is never approval: a planned date on a platform says when we mean
 * to post, nothing more. Posting still needs the recorded approval and the
 * manual publish record from phases 6 and 7.
 */
import { CONTENT_STAGE_LABELS, contentType, isContentStage, type ContentStage } from "./content.ts";

type Parse<T> = { ok: true; value: T } | { ok: false; error: string };
const asRecord = (input: unknown): Record<string, unknown> | null =>
  input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : null;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;

function onlyKeys(body: Record<string, unknown>, allowed: string[]): string | null {
  const extra = Object.keys(body).find((k) => !allowed.includes(k));
  return extra ? `unknown field ${extra}` : null;
}
function optText(body: Record<string, unknown>, key: string, max: number): Parse<string | null | undefined> {
  if (!(key in body)) return { ok: true, value: undefined };
  const v = body[key];
  if (v == null || v === "") return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, error: `${key} must be text` };
  return { ok: true, value: v.trim().slice(0, max) || null };
}
function optList(body: Record<string, unknown>, key: string, max = 50): Parse<string[] | undefined> {
  if (!(key in body)) return { ok: true, value: undefined };
  const v = body[key];
  if (v == null) return { ok: true, value: [] };
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return { ok: false, error: `${key} must be a list of text` };
  const list = [...new Set((v as string[]).map((x) => x.trim()).filter(Boolean))];
  return list.length > max ? { ok: false, error: `${key} takes at most ${max}` } : { ok: true, value: list };
}
function optDate(body: Record<string, unknown>, key: string): Parse<string | null | undefined> {
  if (!(key in body)) return { ok: true, value: undefined };
  const v = body[key];
  if (v == null || v === "") return { ok: true, value: null };
  if (typeof v !== "string" || !DATE.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) return { ok: false, error: `${key} must be a date like 2027-01-31` };
  return { ok: true, value: v };
}

// ---- Calendar ----------------------------------------------------------------

export const CALENDAR_MAX_DAYS = 92;

/** A calendar window: from and to as dates, at most CALENDAR_MAX_DAYS apart. Defaults to this month. */
export function parseCalendarRange(from: string | null, to: string | null, now = new Date()): Parse<{ from: string; to: string }> {
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  const f = from ?? first.toISOString().slice(0, 10);
  const t = to ?? last.toISOString().slice(0, 10);
  if (!DATE.test(f) || !DATE.test(t)) return { ok: false, error: "from and to must be dates like 2027-01-31" };
  const days = (Date.parse(`${t}T00:00:00Z`) - Date.parse(`${f}T00:00:00Z`)) / DAY;
  if (Number.isNaN(days)) return { ok: false, error: "from and to must be real dates" };
  if (days < 0) return { ok: false, error: "to must be on or after from" };
  if (days > CALENDAR_MAX_DAYS) return { ok: false, error: `a calendar covers at most ${CALENDAR_MAX_DAYS} days` };
  return { ok: true, value: { from: f, to: t } };
}

export type CalendarKind = "due" | "planned" | "posted" | "series_due";
export const CALENDAR_KIND_LABEL: Record<CalendarKind, string> = {
  due: "Due", planned: "Planned to post", posted: "Posted", series_due: "Series due",
};

export interface CalendarEntry { date: string; at: string | null; kind: CalendarKind; itemId: string | null; title: string; platformAccount: string | null; stage: string | null; series: string | null; url: string | null }

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Sort calendar entries by day, then time (all-day last), then kind. */
export function sortCalendar(entries: CalendarEntry[]): CalendarEntry[] {
  const order: CalendarKind[] = ["posted", "planned", "due", "series_due"];
  return [...entries].sort((a, b) => a.date.localeCompare(b.date) || cmp(a.at ?? "~", b.at ?? "~") || order.indexOf(a.kind) - order.indexOf(b.kind) || a.title.localeCompare(b.title));
}

/** A planned posting time on one platform. null clears it. Must not be in the past (5 minutes grace). */
export function parsePlan(input: unknown, now = Date.now()): Parse<{ plannedAt: string | null }> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  const bad = onlyKeys(body, ["plannedAt"]);
  if (bad) return { ok: false, error: bad };
  if (body.plannedAt == null || body.plannedAt === "") return { ok: true, value: { plannedAt: null } };
  const at = Date.parse(String(body.plannedAt));
  if (Number.isNaN(at)) return { ok: false, error: "plannedAt must be a date and time" };
  if (at < now - 5 * 60_000) return { ok: false, error: "plannedAt is in the past" };
  return { ok: true, value: { plannedAt: new Date(at).toISOString() } };
}

// ---- Series ------------------------------------------------------------------

export interface SeriesInput { name?: string; description?: string | null; cadenceDays?: number | null; defaultType?: string | null; defaultTargets?: string[]; owner?: string | null; characters?: string[]; archived?: boolean }

export function parseSeries(input: unknown, mode: "create" | "patch"): Parse<SeriesInput> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  const bad = onlyKeys(body, ["name", "description", "cadenceDays", "defaultType", "defaultTargets", "owner", "characters", "archived"]);
  if (bad) return { ok: false, error: bad };
  const out: SeriesInput = {};
  if (mode === "create" || "name" in body) {
    if (typeof body.name !== "string" || !body.name.trim()) return { ok: false, error: "name is required" };
    out.name = body.name.trim().slice(0, 120);
  }
  for (const [key, max] of [["description", 4000], ["owner", 80]] as const) {
    const r = optText(body, key, max);
    if (!r.ok) return r;
    if (r.value !== undefined) out[key] = r.value;
  }
  if ("cadenceDays" in body) {
    const c = body.cadenceDays;
    if (c != null && (typeof c !== "number" || !Number.isInteger(c) || c < 1 || c > 365)) return { ok: false, error: "cadenceDays is a whole number of days from 1 to 365" };
    out.cadenceDays = (c as number | null) ?? null;
  }
  if ("defaultType" in body) {
    if (body.defaultType != null && !contentType(String(body.defaultType))) return { ok: false, error: "defaultType is not a content type" };
    out.defaultType = (body.defaultType as string | null) ?? null;
  }
  for (const key of ["defaultTargets", "characters"] as const) {
    const r = optList(body, key);
    if (!r.ok) return r;
    if (r.value !== undefined) out[key] = r.value;
  }
  if ("archived" in body) {
    if (typeof body.archived !== "boolean") return { ok: false, error: "archived must be true or false" };
    out.archived = body.archived;
  }
  return { ok: true, value: out };
}

/** When the next piece in a series is due, from the last one posted (or last planned/due when none posted yet). */
export function cadenceStatus(cadenceDays: number | null, lastAt: string | null, now = new Date()) {
  if (!cadenceDays) return { nextDueOn: null, overdue: false, daysLate: 0 };
  if (!lastAt) return { nextDueOn: now.toISOString().slice(0, 10), overdue: false, daysLate: 0 };
  const next = new Date(Date.parse(lastAt) + cadenceDays * DAY);
  const late = Math.floor((now.getTime() - next.getTime()) / DAY);
  return { nextDueOn: next.toISOString().slice(0, 10), overdue: late > 0, daysLate: Math.max(0, late) };
}

// ---- Campaigns -----------------------------------------------------------------

export interface CampaignInput { name?: string; goal?: string | null; startsOn?: string | null; endsOn?: string | null; owner?: string | null; notes?: string | null; archived?: boolean }

export function parseCampaign(input: unknown, mode: "create" | "patch"): Parse<CampaignInput> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  const bad = onlyKeys(body, ["name", "goal", "startsOn", "endsOn", "owner", "notes", "archived"]);
  if (bad) return { ok: false, error: bad };
  const out: CampaignInput = {};
  if (mode === "create" || "name" in body) {
    if (typeof body.name !== "string" || !body.name.trim()) return { ok: false, error: "name is required" };
    out.name = body.name.trim().slice(0, 120);
  }
  for (const [key, max] of [["goal", 1000], ["owner", 80], ["notes", 4000]] as const) {
    const r = optText(body, key, max);
    if (!r.ok) return r;
    if (r.value !== undefined) out[key] = r.value;
  }
  for (const key of ["startsOn", "endsOn"] as const) {
    const r = optDate(body, key);
    if (!r.ok) return r;
    if (r.value !== undefined) out[key] = r.value;
  }
  if (out.startsOn && out.endsOn && out.endsOn < out.startsOn) return { ok: false, error: "endsOn must be on or after startsOn" };
  if ("archived" in body) {
    if (typeof body.archived !== "boolean") return { ok: false, error: "archived must be true or false" };
    out.archived = body.archived;
  }
  return { ok: true, value: out };
}

const DONE: ContentStage[] = ["published", "analytics", "archived"];
const STOPPED: ContentStage[] = ["rejected", "cancelled"];

/** Where a campaign's items are: counts per stage, how many are done, and how far through it is. */
export function campaignProgress(stages: string[]) {
  const byStage: Record<string, number> = {};
  for (const s of stages) byStage[s] = (byStage[s] ?? 0) + 1;
  const counted = stages.filter((s) => !isContentStage(s) || !STOPPED.includes(s));
  const done = counted.filter((s) => isContentStage(s) && DONE.includes(s)).length;
  const blocked = stages.filter((s) => s === "blocked" || s === "on_hold").length;
  return {
    total: stages.length, done, blocked, percent: counted.length ? Math.round((done / counted.length) * 100) : 0,
    byStage: Object.entries(byStage).map(([stage, count]) => ({ stage, label: isContentStage(stage) ? CONTENT_STAGE_LABELS[stage] : stage, count })),
  };
}

export function parseIdList(input: unknown): Parse<{ add: string[]; remove: string[] }> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  const bad = onlyKeys(body, ["add", "remove"]);
  if (bad) return { ok: false, error: bad };
  const add = optList(body, "add", 200);
  const remove = optList(body, "remove", 200);
  if (!add.ok) return add;
  if (!remove.ok) return remove;
  const norm = (l: string[] | undefined) => (l ?? []).map((x) => x.toUpperCase());
  const value = { add: norm(add.value), remove: norm(remove.value) };
  if (!value.add.length && !value.remove.length) return { ok: false, error: "send add or remove" };
  if ([...value.add, ...value.remove].some((x) => !/^CNT-\d+$/.test(x))) return { ok: false, error: "items are content ids like CNT-12" };
  return { ok: true, value };
}

// ---- Templates -----------------------------------------------------------------

export interface TemplateCaption { text: string; hashtags: string[]; title?: string | null; altText?: string | null; aiLabel?: boolean }
export interface TemplateInput { name?: string; type?: string; summary?: string | null; series?: string | null; tags?: string[]; targets?: string[]; captions?: Record<string, TemplateCaption>; archived?: boolean }

export function parseTemplate(input: unknown, mode: "create" | "patch"): Parse<TemplateInput> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  const bad = onlyKeys(body, ["name", "type", "summary", "series", "tags", "targets", "captions", "archived"]);
  if (bad) return { ok: false, error: bad };
  const out: TemplateInput = {};
  if (mode === "create" || "name" in body) {
    if (typeof body.name !== "string" || !body.name.trim()) return { ok: false, error: "name is required" };
    out.name = body.name.trim().slice(0, 120);
  }
  if (mode === "create" || "type" in body) {
    if (!contentType(typeof body.type === "string" ? body.type : null)) return { ok: false, error: "type is required and must be a content type" };
    out.type = body.type as string;
  }
  for (const [key, max] of [["summary", 4000], ["series", 120]] as const) {
    const r = optText(body, key, max);
    if (!r.ok) return r;
    if (r.value !== undefined) out[key] = r.value;
  }
  for (const key of ["tags", "targets"] as const) {
    const r = optList(body, key);
    if (!r.ok) return r;
    if (r.value !== undefined) out[key] = r.value;
  }
  if ("captions" in body) {
    const caps = asRecord(body.captions ?? {});
    if (!caps) return { ok: false, error: "captions maps a platform account to a caption" };
    const result: Record<string, TemplateCaption> = {};
    for (const [account, raw] of Object.entries(caps)) {
      const c = asRecord(raw);
      if (!c || typeof c.text !== "string") return { ok: false, error: `the caption for ${account} needs text` };
      const tags = Array.isArray(c.hashtags) ? c.hashtags.map((h) => String(h).replace(/^#+/, "").trim()).filter(Boolean) : [];
      result[account] = { text: c.text.slice(0, 130_000), hashtags: [...new Set(tags)].slice(0, 100),
        title: typeof c.title === "string" ? c.title.slice(0, 1000) : null, altText: typeof c.altText === "string" ? c.altText.slice(0, 5000) : null, aiLabel: c.aiLabel === true };
    }
    out.captions = result;
  }
  if ("archived" in body) {
    if (typeof body.archived !== "boolean") return { ok: false, error: "archived must be true or false" };
    out.archived = body.archived;
  }
  return { ok: true, value: out };
}

/** The body for creating an item from a template: the template's defaults, then what the caller sent. */
export function templateDraft(template: { type: string; summary: string | null; series: string | null; tags: string[]; targets: string[] }, input: unknown): Parse<Record<string, unknown>> {
  const body = asRecord(input) ?? {};
  const bad = onlyKeys(body, ["title", "dueAt", "owner", "projectId", "summary"]);
  if (bad) return { ok: false, error: bad };
  if (typeof body.title !== "string" || !body.title.trim()) return { ok: false, error: "title is required" };
  const summary = (body.summary as string | undefined) ?? template.summary;
  // Only keys with values: the item parser refuses a key that is present but undefined.
  return { ok: true, value: {
    title: body.title.trim(), type: template.type, tags: template.tags, targets: template.targets,
    ...(summary ? { summary } : {}), ...(template.series ? { series: template.series } : {}),
    ...(body.dueAt ? { dueAt: body.dueAt } : {}), ...(body.owner ? { owner: body.owner } : {}), ...(body.projectId ? { projectId: body.projectId } : {}),
  } };
}
