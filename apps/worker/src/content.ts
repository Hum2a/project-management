/**
 * Content management, phase 1 (PRJ-1835, epic PRJ-1834): items, stages,
 * platform accounts and rules, ticket links and the audit trail.
 *
 * Every write records a content_events row (actor, surface, before/after).
 * Publishing does not exist yet; POST /api/content/:id/publish-check is a dry
 * run that always reports the approval gate and audits system-rule hits.
 */
import {
  CONTENT_TYPES,
  SYSTEM_PLATFORM_RULES,
  checkPublish,
  GENERATION_GATED_TYPES,
  contentRegistry,
  contentSlug,
  contentType,
  ipFlags,
  isContentPlatform,
  isContentStage,
  nextContentStage,
  normalizeHandle,
  parseContentDraft,
  parseExpectedVersion,
  parsePlatformRules,
  planStageTransition,
  systemRuleFor,
  DEFAULT_PLATFORM_RULES,
  type AgentAuth,
  type ContentBlocker,
  type ContentDraft,
  type ContentStage,
  type PlatformRules,
} from "@pm/core";
import type { Hono } from "hono";
import { type Sql, num, text } from "./db.ts";
import type { Env } from "./env.ts";
import { agentWrite, dbJson } from "./http.ts";
import { approvalGate, publishInputs } from "./content-approvals.ts";

type Via = "ui" | "api" | "mcp" | "system";
export const viaOf = (auth: Pick<AgentAuth, "via">): Via => (auth.via === "session" ? "ui" : auth.via === "mcp" ? "mcp" : "api");

export interface ContentItem {
  id: string; number: number; slug: string; title: string; type: string; typeLabel: string;
  stage: ContentStage; resumeStage: ContentStage | null; nextStage: string | null;
  blocker: ContentBlocker | null; stageReason: string | null; summary: string | null;
  projectId: string | null; series: string | null; owner: string | null; assignees: string[];
  priority: number; dueAt: string | null; timezone: string; language: string;
  tags: string[]; topics: string[]; franchises: string[]; characters: string[]; collaborators: string[];
  rightsOrigin: string; rightsStatus: string; ipRisk: string; ipFlags: string[]; licenceNotes: string | null;
  aiGenerated: boolean | null; parentId: string | null; metadata: Record<string, unknown>;
  version: number;
  /** Bumps only when what gets published changes (PRJ-1840); approvals and checks pin this. */
  contentVersion: number;
  createdBy: string; createdAt: string | null; updatedAt: string | null; archivedAt: string | null;
}

/** Fields that change what gets published. Editing any of them makes approvals and checks stale. */
export const PUBLISHED_FIELDS = ["title", "type", "summary", "metadata", "characters", "franchises", "aiGenerated", "language", "rightsOrigin"] as const;

const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const json = <T>(value: unknown, fallback: T): T => {
  if (value == null) return fallback;
  if (typeof value === "string") { try { return JSON.parse(value) as T; } catch { return fallback; } }
  return value as T;
};
const bool = (value: unknown): boolean | null => (value == null ? null : value === true || value === "t" || value === "true");

export function itemRow(row: Record<string, unknown>): ContentItem {
  const type = String(row.type ?? "other");
  const stage = (isContentStage(row.stage) ? row.stage : "idea") as ContentStage;
  const resumeStage = isContentStage(row.resume_stage) ? (row.resume_stage as ContentStage) : null;
  const franchises = list(row.franchises);
  const rightsOrigin = String(row.rights_origin ?? "unknown");
  const ipRisk = String(row.ip_risk ?? "unknown");
  return {
    id: String(row.id), number: num(row.number), slug: String(row.slug ?? ""), title: String(row.title ?? ""),
    type, typeLabel: contentType(type)?.label ?? type, stage, resumeStage, nextStage: nextContentStage(type, stage, resumeStage),
    blocker: json<ContentBlocker | null>(row.blocker, null), stageReason: text(row.stage_reason), summary: text(row.summary),
    projectId: text(row.project_id), series: text(row.series), owner: text(row.owner), assignees: list(row.assignees),
    priority: num(row.priority), dueAt: text(row.due_at), timezone: String(row.timezone ?? "Europe/London"), language: String(row.language ?? "en-GB"),
    tags: list(row.tags), topics: list(row.topics), franchises, characters: list(row.characters), collaborators: list(row.collaborators),
    rightsOrigin, rightsStatus: String(row.rights_status ?? "unknown"), ipRisk, ipFlags: ipFlags({ rightsOrigin, franchises, ipRisk }),
    licenceNotes: text(row.licence_notes), aiGenerated: bool(row.ai_generated), parentId: text(row.parent_id),
    metadata: json<Record<string, unknown>>(row.metadata, {}), version: num(row.version) || 1, contentVersion: num(row.content_version) || 1, createdBy: String(row.created_by ?? ""),
    createdAt: text(row.created_at), updatedAt: text(row.updated_at), archivedAt: text(row.archived_at),
  };
}

export interface PlatformAccount {
  key: string; platform: string; handle: string; label: string | null; owner: string | null; purpose: string | null;
  rules: PlatformRules; credentialRef: string | null; connection: string; connectionCheckedAt: string | null;
  systemRules: typeof SYSTEM_PLATFORM_RULES[number][]; createdAt: string | null; updatedAt: string | null; archivedAt: string | null;
}
export function accountRow(row: Record<string, unknown>): PlatformAccount {
  const platform = String(row.platform ?? "other");
  const handle = String(row.handle ?? "");
  const parsed = parsePlatformRules(json<unknown>(row.rules, {}));
  return {
    key: String(row.key), platform, handle, label: text(row.label), owner: text(row.owner), purpose: text(row.purpose),
    rules: parsed.ok ? parsed.value : { ...DEFAULT_PLATFORM_RULES }, credentialRef: text(row.credential_ref),
    connection: String(row.connection ?? "unknown"), connectionCheckedAt: text(row.connection_checked_at),
    systemRules: SYSTEM_PLATFORM_RULES.filter((rule) => rule.platform === platform && rule.handle === normalizeHandle(handle)),
    createdAt: text(row.created_at), updatedAt: text(row.updated_at), archivedAt: text(row.archived_at),
  };
}

export async function recordEvent(sql: Sql, event: { itemId?: string | null; assetId?: string | null; characterId?: string | null; platformAccount?: string | null; actor: string; via: Via; action: string; before?: unknown; after?: unknown; note?: string | null }) {
  // asset_id arrives with the library (1013), character_id with character sheets (1014); other events leave them null.
  await sql`INSERT INTO content_events (id, item_id, asset_id, character_id, platform_account, actor, via, action, before, after, note)
    VALUES (${crypto.randomUUID()}, ${event.itemId ?? null}, ${event.assetId ?? null}, ${event.characterId ?? null}, ${event.platformAccount ?? null}, ${event.actor}, ${event.via}, ${event.action},
      ${event.before === undefined ? null : JSON.stringify(event.before)}::jsonb, ${event.after === undefined ? null : JSON.stringify(event.after)}::jsonb, ${event.note ?? null})`;
}


/** Accepts the CNT-n key, a bare number or the slug. */
export async function loadItem(sql: Sql, ref: string): Promise<ContentItem | null> {
  const key = /^\d+$/.test(ref) ? `CNT-${ref}` : ref.toUpperCase().startsWith("CNT-") ? `CNT-${ref.slice(4)}` : null;
  const rows = key
    ? await sql`SELECT * FROM content_items WHERE id = ${key}`
    : await sql`SELECT * FROM content_items WHERE slug = ${ref}`;
  return rows[0] ? itemRow(rows[0]) : null;
}

export interface ContentListQuery {
  type?: string | null; stage?: string | null; project?: string | null; owner?: string | null; series?: string | null;
  tag?: string | null; character?: string | null; q?: string | null; archived?: "hide" | "only" | "include"; limit: number; offset: number;
}
export function parseContentListQuery(get: (key: string) => string | undefined): ContentListQuery | { error: string } {
  const limit = Number(get("limit") ?? 50);
  const offset = Number(get("offset") ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) return { error: "limit must be 1 to 200" };
  if (!Number.isInteger(offset) || offset < 0) return { error: "offset must be 0 or more" };
  const archived = (get("archived") ?? "hide") as ContentListQuery["archived"];
  if (!["hide", "only", "include"].includes(String(archived))) return { error: "archived must be hide, only or include" };
  const stage = get("stage") || null;
  if (stage && !isContentStage(stage)) return { error: `unknown stage "${stage}"` };
  const type = get("type") || null;
  if (type && !contentType(type)) return { error: `unknown type "${type}"` };
  const q = (get("q") ?? "").trim().slice(0, 200) || null;
  return { type, stage, project: get("project") || null, owner: get("owner") || null, series: get("series") || null,
    tag: get("tag") || null, character: get("character") || null, q, archived, limit, offset };
}

export async function listItems(sql: Sql, query: ContentListQuery) {
  const like = query.q ? `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const archived = query.archived ?? "hide";
  const rows = await sql`SELECT *, count(*) OVER () AS total FROM content_items
    WHERE (${query.type}::text IS NULL OR type = ${query.type})
      AND (${query.stage}::text IS NULL OR stage = ${query.stage})
      AND (${query.project}::text IS NULL OR project_id = ${query.project})
      AND (${query.owner}::text IS NULL OR owner = ${query.owner} OR ${query.owner} = ANY(assignees))
      AND (${query.series}::text IS NULL OR series = ${query.series})
      AND (${query.tag}::text IS NULL OR ${query.tag} = ANY(tags))
      AND (${query.character}::text IS NULL OR ${query.character} = ANY(characters))
      AND (${like}::text IS NULL OR title ILIKE ${like} OR coalesce(summary, '') ILIKE ${like} OR array_to_string(tags, ' ') ILIKE ${like})
      AND (${archived} = 'include' OR (${archived} = 'hide' AND archived_at IS NULL) OR (${archived} = 'only' AND archived_at IS NOT NULL))
    ORDER BY updated_at DESC, number DESC
    LIMIT ${query.limit} OFFSET ${query.offset}`;
  return { items: rows.map(itemRow), total: num(rows[0]?.total), limit: query.limit, offset: query.offset };
}

export async function contentSummary(sql: Sql) {
  const stages = await sql`SELECT stage, count(*)::int AS n FROM content_items WHERE archived_at IS NULL GROUP BY stage`;
  const types = await sql`SELECT type, count(*)::int AS n FROM content_items WHERE archived_at IS NULL GROUP BY type`;
  const due = await sql`SELECT count(*)::int AS n FROM content_items WHERE archived_at IS NULL AND due_at IS NOT NULL
    AND due_at < now() + interval '7 days' AND stage NOT IN ('published', 'analytics', 'archived', 'cancelled', 'rejected')`;
  const recent = await sql`SELECT e.item_id, e.actor, e.via, e.action, e.note, e.created_at, i.title FROM content_events e
    LEFT JOIN content_items i ON i.account_id = e.account_id AND i.id = e.item_id ORDER BY e.created_at DESC LIMIT 10`;
  const byStage = Object.fromEntries(stages.map((r) => [String(r.stage), num(r.n)]));
  return {
    total: stages.reduce((sum, r) => sum + num(r.n), 0),
    byStage, byType: Object.fromEntries(types.map((r) => [String(r.type), num(r.n)])),
    needsApproval: byStage.approval ?? 0, blocked: byStage.blocked ?? 0, onHold: byStage.on_hold ?? 0,
    dueWithinWeek: num(due[0]?.n),
    // Honest gaps: these surfaces arrive in later phases, so they are null, never zero.
    scheduledThisWeek: null, publishFailures: null, costThisMonth: null,
    recent: recent.map((r) => ({ itemId: text(r.item_id), title: text(r.title), actor: String(r.actor), via: String(r.via), action: String(r.action), note: text(r.note), at: text(r.created_at) })),
  };
}

async function itemDetail(sql: Sql, item: ContentItem) {
  const targets = await sql`SELECT t.platform_account, t.publish_state, t.post_url, t.updated_at, a.platform, a.handle, a.label
    FROM content_targets t JOIN content_platform_accounts a ON a.account_id = t.account_id AND a.key = t.platform_account
    WHERE t.item_id = ${item.id} ORDER BY a.platform, a.handle`;
  const links = await sql`SELECT ticket_ref, created_by, created_at FROM content_ticket_links WHERE item_id = ${item.id} ORDER BY created_at`;
  const children = await sql`SELECT id, title, type, stage FROM content_items WHERE parent_id = ${item.id} ORDER BY number`;
  const events = await sql`SELECT id, actor, via, action, before, after, note, created_at FROM content_events WHERE item_id = ${item.id} ORDER BY created_at DESC LIMIT 100`;
  // Two-way links: library assets that belong to this item (PRJ-1837).
  const assets = await sql`SELECT id, title, kind, storage, is_current, is_final, created_at FROM content_assets
    WHERE item_id = ${item.id} AND archived_at IS NULL ORDER BY is_current DESC, number DESC LIMIT 100`;
  const people = [item.owner, ...item.assignees].filter((p): p is string => Boolean(p));
  return {
    item,
    targets: targets.map((r) => {
      const platform = String(r.platform);
      const handle = String(r.handle);
      // Planning warning: someone on the item may not post here, so someone else has to.
      const warnings = people.map((person) => systemRuleFor(person, platform, handle, item.type, item.series))
        .filter((rule, index, all): rule is NonNullable<typeof rule> => rule != null && all.indexOf(rule) === index)
        .map((rule) => rule.reason);
      return { platformAccount: String(r.platform_account), platform, handle, label: text(r.label), publishState: String(r.publish_state), postUrl: text(r.post_url), updatedAt: text(r.updated_at), warnings };
    }),
    links: links.map((r) => ({ ticket: String(r.ticket_ref), createdBy: String(r.created_by), createdAt: text(r.created_at), url: ticketUrl(String(r.ticket_ref)) })),
    children: children.map((r) => ({ id: String(r.id), title: String(r.title), type: String(r.type), stage: String(r.stage) })),
    assets: assets.map((r) => ({ id: String(r.id), title: String(r.title), kind: String(r.kind), storage: String(r.storage),
      isCurrent: bool(r.is_current) ?? true, isFinal: bool(r.is_final) ?? false, createdAt: text(r.created_at) })),
    events: events.map((r) => ({ id: String(r.id), actor: String(r.actor), via: String(r.via), action: String(r.action), before: json(r.before, null), after: json(r.after, null), note: text(r.note), at: text(r.created_at) })),
    checklists: { review: contentType(item.type)?.reviewChecklist ?? [], rights: contentType(item.type)?.rightsChecklist ?? [] },
  };
}

const TICKET_REF = /^(PRJ-\d{1,7}|linear:[A-Za-z0-9:-]{3,80}|[\w.-]{1,100}\/[\w.-]{1,100}#\d{1,7})$/;
function ticketUrl(ref: string): string | null {
  if (/^PRJ-\d+$/.test(ref)) return `https://projects.humza.website/issues/${ref}`;
  const gh = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(ref);
  if (gh) return `https://github.com/${gh[1]}/issues/${gh[2]}`;
  return null;
}

async function allocateNumber(sql: Sql): Promise<number> {
  const rows = await sql`INSERT INTO account_counters (name, value) VALUES ('content', 1)
    ON CONFLICT (account_id, name) DO UPDATE SET value = account_counters.value + 1 RETURNING value`;
  return num(rows[0]?.value);
}

async function knownAccounts(sql: Sql, keys: string[]): Promise<string[]> {
  if (!keys.length) return [];
  const rows = await sql`SELECT key FROM content_platform_accounts WHERE key = ANY(${keys}) AND archived_at IS NULL`;
  const found = new Set(rows.map((r) => String(r.key)));
  return keys.filter((key) => !found.has(key));
}

function snapshot(item: ContentItem) {
  const { ipFlags: _flags, typeLabel: _label, nextStage: _next, ...rest } = item;
  return rest;
}

export async function createItem(sql: Sql, draft: ContentDraft, actor: string, via: Via) {
  const missingTargets = await knownAccounts(sql, draft.targets ?? []);
  if (missingTargets.length) return { status: 400, body: { error: `unknown platform account(s): ${missingTargets.join(", ")}` } };
  const parent = draft.parentId ? await loadItem(sql, draft.parentId) : null;
  if (draft.parentId && !parent) return { status: 400, body: { error: `parent ${draft.parentId} not found` } };
  const number = await allocateNumber(sql);
  const id = `CNT-${number}`;
  const title = draft.title as string;
  const rows = await sql`INSERT INTO content_items (id, number, slug, title, type, summary, project_id, series, owner, assignees, priority, due_at,
      timezone, language, tags, topics, franchises, characters, collaborators, rights_origin, rights_status, ip_risk, licence_notes, ai_generated, parent_id, metadata, created_by)
    VALUES (${id}, ${number}, ${contentSlug(title, crypto.randomUUID())}, ${title}, ${draft.type as string}, ${draft.summary ?? null}, ${draft.projectId ?? null},
      ${draft.series ?? null}, ${draft.owner ?? null}, ${draft.assignees ?? []}, ${draft.priority ?? 0}, ${draft.dueAt ?? null},
      ${draft.timezone ?? "Europe/London"}, ${draft.language ?? "en-GB"}, ${draft.tags ?? []}, ${draft.topics ?? []}, ${draft.franchises ?? []},
      ${draft.characters ?? []}, ${draft.collaborators ?? []}, ${draft.rightsOrigin ?? "unknown"}, ${draft.rightsStatus ?? "unknown"},
      ${draft.ipRisk ?? (draft.rightsOrigin === "fan-inspired" ? "medium" : "unknown")}, ${draft.licenceNotes ?? null}, ${draft.aiGenerated ?? null},
      ${parent?.id ?? null}, ${JSON.stringify(draft.metadata ?? {})}::jsonb, ${actor})
    RETURNING *`;
  const item = itemRow(rows[0] ?? {});
  for (const key of draft.targets ?? []) {
    await sql`INSERT INTO content_targets (item_id, platform_account) VALUES (${id}, ${key}) ON CONFLICT DO NOTHING`;
  }
  await recordEvent(sql, { itemId: id, actor, via, action: "created", after: snapshot(item) });
  return { status: 201, body: await itemDetail(sql, item) };
}

const COLUMN_OF: Record<string, string> = {
  title: "title", type: "type", summary: "summary", projectId: "project_id", series: "series", owner: "owner", assignees: "assignees",
  priority: "priority", dueAt: "due_at", timezone: "timezone", language: "language", tags: "tags", topics: "topics", franchises: "franchises",
  characters: "characters", collaborators: "collaborators", rightsOrigin: "rights_origin", rightsStatus: "rights_status", ipRisk: "ip_risk",
  licenceNotes: "licence_notes", aiGenerated: "ai_generated", parentId: "parent_id", metadata: "metadata",
};

export async function patchItem(sql: Sql, ref: string, draft: ContentDraft, expectedVersion: number, actor: string, via: Via) {
  const before = await loadItem(sql, ref);
  if (!before) return { status: 404, body: { error: "not found" } };
  if (before.version !== expectedVersion) return { status: 409, body: { error: `someone else changed this item (now version ${before.version}); reload and try again`, currentVersion: before.version } };
  const merged = { ...snapshot(before), ...draft } as Record<string, unknown>;
  if (draft.rightsOrigin === "fan-inspired" || (merged.rightsOrigin === "fan-inspired" && draft.ipRisk === "none")) {
    if (merged.ipRisk === "none") return { status: 400, body: { error: "fan-inspired content cannot have IP risk none" } };
  }
  if (draft.parentId) {
    const parent = await loadItem(sql, draft.parentId);
    if (!parent) return { status: 400, body: { error: `parent ${draft.parentId} not found` } };
    if (parent.id === before.id) return { status: 400, body: { error: "an item cannot be its own parent" } };
    merged.parentId = parent.id;
  }
  const snap = snapshot(before) as Record<string, unknown>;
  const contentChanged = PUBLISHED_FIELDS.some((key) => key in draft && JSON.stringify(merged[key] ?? null) !== JSON.stringify(snap[key] ?? null));
  const rows = await sql`UPDATE content_items SET
      content_version = content_version + ${contentChanged ? 1 : 0},
      title = ${merged.title as string}, type = ${merged.type as string}, summary = ${(merged.summary as string | null) ?? null},
      project_id = ${(merged.projectId as string | null) ?? null}, series = ${(merged.series as string | null) ?? null}, owner = ${(merged.owner as string | null) ?? null},
      assignees = ${merged.assignees as string[]}, priority = ${merged.priority as number}, due_at = ${(merged.dueAt as string | null) ?? null},
      timezone = ${merged.timezone as string}, language = ${merged.language as string}, tags = ${merged.tags as string[]}, topics = ${merged.topics as string[]},
      franchises = ${merged.franchises as string[]}, characters = ${merged.characters as string[]}, collaborators = ${merged.collaborators as string[]},
      rights_origin = ${merged.rightsOrigin as string}, rights_status = ${merged.rightsStatus as string}, ip_risk = ${merged.ipRisk as string},
      licence_notes = ${(merged.licenceNotes as string | null) ?? null}, ai_generated = ${(merged.aiGenerated as boolean | null) ?? null},
      parent_id = ${(merged.parentId as string | null) ?? null}, metadata = ${JSON.stringify(merged.metadata ?? {})}::jsonb,
      version = version + 1, updated_at = now()
    WHERE id = ${before.id} AND version = ${expectedVersion} RETURNING *`;
  if (!rows[0]) return { status: 409, body: { error: "someone else changed this item; reload and try again" } };
  const after = itemRow(rows[0]);
  const changed = Object.keys(draft).filter((key) => key in COLUMN_OF);
  await recordEvent(sql, { itemId: before.id, actor, via, action: "edited",
    before: Object.fromEntries(changed.map((key) => [key, (snapshot(before) as Record<string, unknown>)[key]])),
    after: Object.fromEntries(changed.map((key) => [key, (snapshot(after) as Record<string, unknown>)[key]])) });
  return { status: 200, body: await itemDetail(sql, after) };
}

/** Whether a person confirmed generation for the item's current content version (PRJ-1849). */
export async function generationApprovedFor(sql: Sql, item: ContentItem): Promise<boolean> {
  const rows = await sql`SELECT 1 FROM content_events WHERE item_id = ${item.id} AND action = 'generation_approved'
    AND (after->>'contentVersion')::int = ${item.contentVersion} LIMIT 1`;
  return Boolean(rows[0]);
}

export async function transitionItem(sql: Sql, ref: string, body: Record<string, unknown>, actor: string, via: Via) {
  const item = await loadItem(sql, ref);
  if (!item) return { status: 404, body: { error: "not found" } };
  const expected = parseExpectedVersion(body);
  if (expected != null && expected !== item.version) return { status: 409, body: { error: `someone else changed this item (now version ${item.version}); reload and try again`, currentVersion: item.version } };
  const rawBlocker = body.blocker && typeof body.blocker === "object" ? body.blocker as Record<string, unknown> : null;
  const to = String(body.to ?? "");
  // Scheduling needs a live approval for this exact content version on every target (PRJ-1840).
  const approvals = to === "scheduled" ? (await approvalGate(sql, item)).state : null;
  const generationApproved = GENERATION_GATED_TYPES.includes(item.type) ? await generationApprovedFor(sql, item) : null;
  const plan = planStageTransition(item, {
    to, approvals, generationApproved,
    reason: typeof body.reason === "string" ? body.reason : null,
    blocker: rawBlocker ? { kind: String(rawBlocker.kind ?? "") as ContentBlocker["kind"], note: String(rawBlocker.note ?? ""), ref: typeof rawBlocker.ref === "string" ? rawBlocker.ref : null } : null,
  });
  if (!plan.ok) return { status: plan.status, body: { error: plan.error, ...(plan.missing ? { missing: plan.missing } : {}) } };
  const rows = await sql`UPDATE content_items SET stage = ${plan.stage}, resume_stage = ${plan.resumeStage},
      blocker = ${plan.blocker ? JSON.stringify(plan.blocker) : null}::jsonb, stage_reason = ${plan.reason},
      version = version + 1, updated_at = now()
    WHERE id = ${item.id} AND version = ${item.version} RETURNING *`;
  if (!rows[0]) return { status: 409, body: { error: "someone else changed this item; reload and try again" } };
  const after = itemRow(rows[0]);
  await recordEvent(sql, { itemId: item.id, actor, via, action: "stage", before: { stage: item.stage, resumeStage: item.resumeStage, blocker: item.blocker },
    after: { stage: after.stage, resumeStage: after.resumeStage, blocker: after.blocker }, note: plan.reason });
  return { status: 200, body: await itemDetail(sql, after) };
}

async function setArchived(sql: Sql, ref: string, archived: boolean, actor: string, via: Via) {
  const item = await loadItem(sql, ref);
  if (!item) return { status: 404, body: { error: "not found" } };
  if (Boolean(item.archivedAt) === archived) return { status: 409, body: { error: archived ? "already archived" : "not archived" } };
  const rows = archived
    ? await sql`UPDATE content_items SET archived_at = now(), version = version + 1, updated_at = now() WHERE id = ${item.id} RETURNING *`
    : await sql`UPDATE content_items SET archived_at = NULL, version = version + 1, updated_at = now() WHERE id = ${item.id} RETURNING *`;
  const after = itemRow(rows[0] ?? {});
  await recordEvent(sql, { itemId: item.id, actor, via, action: archived ? "archived" : "restored" });
  return { status: 200, body: await itemDetail(sql, after) };
}

async function duplicateItem(sql: Sql, ref: string, actor: string, via: Via) {
  const source = await loadItem(sql, ref);
  if (!source) return { status: 404, body: { error: "not found" } };
  const s = snapshot(source);
  const result = await createItem(sql, {
    title: `${source.title} (copy)`.slice(0, 200), type: s.type, summary: s.summary, projectId: s.projectId, series: s.series, owner: s.owner,
    assignees: s.assignees, priority: s.priority, timezone: s.timezone, language: s.language, tags: s.tags, topics: s.topics,
    franchises: s.franchises, characters: s.characters, collaborators: s.collaborators, rightsOrigin: s.rightsOrigin as ContentDraft["rightsOrigin"],
    // Rights are re-checked on the copy: never carry "cleared" over silently.
    rightsStatus: "unchecked", ipRisk: s.ipRisk as ContentDraft["ipRisk"], licenceNotes: s.licenceNotes, aiGenerated: s.aiGenerated,
    parentId: s.parentId, metadata: s.metadata,
  }, actor, via);
  if (result.status === 201) {
    const copyId = (result.body as { item: ContentItem }).item.id;
    await recordEvent(sql, { itemId: copyId, actor, via, action: "duplicated", note: `from ${source.id}` });
  }
  return result;
}

async function setTargets(sql: Sql, ref: string, body: Record<string, unknown>, actor: string, via: Via) {
  const item = await loadItem(sql, ref);
  if (!item) return { status: 404, body: { error: "not found" } };
  const keys = body.accounts;
  if (!Array.isArray(keys) || keys.some((k) => typeof k !== "string") || keys.length > 30) return { status: 400, body: { error: "accounts must be a list of up to 30 platform account keys" } };
  const wanted = [...new Set(keys as string[])];
  const missing = await knownAccounts(sql, wanted);
  if (missing.length) return { status: 400, body: { error: `unknown platform account(s): ${missing.join(", ")}` } };
  const current = (await sql`SELECT platform_account, publish_state FROM content_targets WHERE item_id = ${item.id}`).map((r) => ({ key: String(r.platform_account), state: String(r.publish_state) }));
  const removing = current.filter((t) => !wanted.includes(t.key));
  const locked = removing.filter((t) => ["publishing", "published"].includes(t.state));
  if (locked.length) return { status: 409, body: { error: `cannot remove targets that are publishing or published: ${locked.map((t) => t.key).join(", ")}` } };
  for (const t of removing) await sql`DELETE FROM content_targets WHERE item_id = ${item.id} AND platform_account = ${t.key}`;
  for (const key of wanted) await sql`INSERT INTO content_targets (item_id, platform_account) VALUES (${item.id}, ${key}) ON CONFLICT DO NOTHING`;
  await recordEvent(sql, { itemId: item.id, actor, via, action: "targets", before: current.map((t) => t.key), after: wanted });
  return { status: 200, body: await itemDetail(sql, item) };
}

async function addLink(sql: Sql, ref: string, body: Record<string, unknown>, actor: string, via: Via) {
  const item = await loadItem(sql, ref);
  if (!item) return { status: 404, body: { error: "not found" } };
  const ticket = typeof body.ticket === "string" ? body.ticket.trim() : "";
  if (!TICKET_REF.test(ticket)) return { status: 400, body: { error: "ticket must be PRJ-123, linear:MUD-12 or owner/repo#12" } };
  const rows = await sql`INSERT INTO content_ticket_links (item_id, ticket_ref, created_by) VALUES (${item.id}, ${ticket}, ${actor}) ON CONFLICT DO NOTHING RETURNING ticket_ref`;
  if (rows.length) await recordEvent(sql, { itemId: item.id, actor, via, action: "linked", after: { ticket } });
  return { status: rows.length ? 201 : 200, body: await itemDetail(sql, item) };
}

async function removeLink(sql: Sql, ref: string, ticket: string, actor: string, via: Via) {
  const item = await loadItem(sql, ref);
  if (!item) return { status: 404, body: { error: "not found" } };
  const rows = await sql`DELETE FROM content_ticket_links WHERE item_id = ${item.id} AND ticket_ref = ${ticket} RETURNING ticket_ref`;
  if (!rows.length) return { status: 404, body: { error: "link not found" } };
  await recordEvent(sql, { itemId: item.id, actor, via, action: "unlinked", before: { ticket } });
  return { status: 200, body: await itemDetail(sql, item) };
}

export async function publishCheck(sql: Sql, ref: string, body: Record<string, unknown>, actor: string, via: Via) {
  const item = await loadItem(sql, ref);
  if (!item) return { status: 404, body: { error: "not found" } };
  const key = typeof body.platformAccount === "string" ? body.platformAccount : "";
  const rows = await sql`SELECT * FROM content_platform_accounts WHERE key = ${key}`;
  if (!rows[0]) return { status: 400, body: { error: `unknown platform account "${key}"` } };
  const account = accountRow(rows[0]);
  // The approval must be live for the item's current content version and this account (PRJ-1840).
  const inputs = await publishInputs(sql, item, account.key);
  const result = checkPublish({ actor, account, item: { type: item.type, series: item.series, stage: item.stage, rightsStatus: item.rightsStatus, ipRisk: item.ipRisk }, approval: inputs.approval, ipDecision: inputs.ipDecision });
  await recordEvent(sql, { itemId: item.id, platformAccount: account.key, actor, via, action: result.systemRuleHit ? "rule_blocked" : "publish_check",
    after: { allowed: result.allowed, rules: result.blocks.map((b) => b.rule) }, note: result.systemRuleHit ? `System rule ${result.systemRuleHit} stopped ${actor}` : null });
  return { status: 200, body: { item: item.id, platformAccount: account.key, actor, approvalId: inputs.approvalId, contentVersion: item.contentVersion, ...result } };
}

// ---- Platform accounts -----------------------------------------------------

const CREDENTIAL_REF = /^[A-Z][A-Z0-9_]{2,63}$/;
const CONNECTIONS = ["unknown", "not-connected", "manual", "connected", "error"];

function parseAccountBody(body: Record<string, unknown>, mode: "create" | "patch") {
  const allowed = new Set(["platform", "handle", "label", "owner", "purpose", "rules", "credentialRef", "connection"]);
  const unknown = Object.keys(body).filter((k) => !allowed.has(k));
  if (unknown.length) return { error: `unknown field(s): ${unknown.join(", ")}` };
  if (mode === "patch" && ("platform" in body || "handle" in body)) return { error: "platform and handle cannot change; add a new account instead" };
  const out: Record<string, unknown> = {};
  if (mode === "create") {
    if (!isContentPlatform(body.platform)) return { error: "platform must be one of instagram, threads, tiktok, youtube, x, reddit, facebook, podcast, website, github, other" };
    const handle = normalizeHandle(typeof body.handle === "string" ? body.handle : "");
    if (!/^[\w.-]{1,100}$/.test(handle)) return { error: "handle is required (letters, numbers, dots, dashes, underscores)" };
    out.platform = body.platform;
    out.handle = handle;
  }
  for (const key of ["label", "owner", "purpose"]) {
    if (!(key in body)) continue;
    const value = body[key];
    if (value !== null && (typeof value !== "string" || value.length > 300)) return { error: `${key} must be text up to 300 characters` };
    out[key] = value === null ? null : (value as string).trim() || null;
  }
  if ("credentialRef" in body) {
    const value = body.credentialRef;
    // A NAME of a Worker secret, never the secret itself.
    if (value !== null && (typeof value !== "string" || !CREDENTIAL_REF.test(value))) return { error: "credentialRef must be the NAME of a Worker secret, like INSTAGRAM_BOUNCE_TOKEN (never the token itself)" };
    out.credentialRef = value;
  }
  if ("connection" in body) {
    if (typeof body.connection !== "string" || !CONNECTIONS.includes(body.connection)) return { error: `connection must be one of ${CONNECTIONS.join(", ")}` };
    out.connection = body.connection;
  }
  if ("rules" in body || mode === "create") {
    const rules = parsePlatformRules(body.rules);
    if (!rules.ok) return { error: rules.error };
    out.rules = rules.value;
  }
  return { value: out };
}

export async function listAccounts(sql: Sql, includeArchived: boolean) {
  const rows = includeArchived
    ? await sql`SELECT * FROM content_platform_accounts ORDER BY platform, handle`
    : await sql`SELECT * FROM content_platform_accounts WHERE archived_at IS NULL ORDER BY platform, handle`;
  return { accounts: rows.map(accountRow), systemRules: SYSTEM_PLATFORM_RULES };
}

async function createAccount(sql: Sql, body: Record<string, unknown>, actor: string, via: Via) {
  const parsed = parseAccountBody(body, "create");
  if ("error" in parsed) return { status: 400, body: { error: parsed.error } };
  const v = parsed.value as Record<string, unknown>;
  const key = `${v.platform}-${String(v.handle).replace(/[^\w-]/g, "-")}`.toLowerCase();
  const rows = await sql`INSERT INTO content_platform_accounts (key, platform, handle, label, owner, purpose, rules, credential_ref, connection)
    VALUES (${key}, ${v.platform as string}, ${v.handle as string}, ${(v.label as string | null) ?? null}, ${(v.owner as string | null) ?? null},
      ${(v.purpose as string | null) ?? null}, ${JSON.stringify(v.rules)}::jsonb, ${(v.credentialRef as string | null) ?? null}, ${(v.connection as string) ?? "unknown"})
    ON CONFLICT DO NOTHING RETURNING *`;
  if (!rows[0]) return { status: 409, body: { error: `an account for ${v.platform} @${v.handle} already exists` } };
  const account = accountRow(rows[0]);
  await recordEvent(sql, { platformAccount: key, actor, via, action: "account_created", after: account });
  return { status: 201, body: account };
}

async function patchAccount(sql: Sql, key: string, body: Record<string, unknown>, actor: string, via: Via) {
  const existing = await sql`SELECT * FROM content_platform_accounts WHERE key = ${key}`;
  if (!existing[0]) return { status: 404, body: { error: "not found" } };
  const parsed = parseAccountBody(body, "patch");
  if ("error" in parsed) return { status: 400, body: { error: parsed.error } };
  const before = accountRow(existing[0]);
  const v = { ...before, ...(parsed.value as Record<string, unknown>) } as PlatformAccount & Record<string, unknown>;
  const rows = await sql`UPDATE content_platform_accounts SET label = ${v.label}, owner = ${v.owner}, purpose = ${v.purpose},
      rules = ${JSON.stringify(v.rules)}::jsonb, credential_ref = ${v.credentialRef}, connection = ${v.connection},
      connection_checked_at = ${"connection" in body ? new Date().toISOString() : before.connectionCheckedAt}, updated_at = now()
    WHERE key = ${key} RETURNING *`;
  const after = accountRow(rows[0] ?? {});
  await recordEvent(sql, { platformAccount: key, actor, via, action: "account_edited", before, after });
  return { status: 200, body: after };
}

// ---- Routes ----------------------------------------------------------------

const asObject = (body: unknown): Record<string, unknown> => (body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {});

export function registerContentRoutes(app: Hono<{ Bindings: Env }>): void {
app.get("/api/content/types", (c) => {
    c.header("cache-control", "public, max-age=300");
    return c.json(contentRegistry());
  });
app.get("/api/content/summary", (c) => dbJson(c, (sql) => contentSummary(sql)));
app.get("/api/content/platform-accounts", (c) => dbJson(c, (sql) => listAccounts(sql, c.req.query("archived") === "include")));
app.post("/api/content/platform-accounts", (c) => agentWrite(c, "content-account-create", 30, (sql, agent, body, auth) => createAccount(sql, asObject(body), agent, viaOf(auth))));
app.patch("/api/content/platform-accounts/:key", (c) => agentWrite(c, "content-account-patch", 60, (sql, agent, body, auth) => patchAccount(sql, c.req.param("key"), asObject(body), agent, viaOf(auth))));

app.get("/api/content", (c) => dbJson(c, (sql) => {
    const query = parseContentListQuery((key) => c.req.query(key));
    if ("error" in query) return Promise.resolve(query);
    return listItems(sql, query);
  }));
app.post("/api/content", (c) => agentWrite(c, "content-create", 60, (sql, agent, body, auth) => {
    const parsed = parseContentDraft(body, "create");
    if (!parsed.ok) return Promise.resolve({ status: 400, body: { error: parsed.error } });
    return createItem(sql, parsed.value, agent, viaOf(auth));
  }));
app.get("/api/content/:id", (c) => dbJson(c, async (sql) => {
    const item = await loadItem(sql, c.req.param("id"));
    return item ? itemDetail(sql, item) : { error: "not found" };
  }));
app.patch("/api/content/:id", (c) => agentWrite(c, "content-patch", 120, (sql, agent, body, auth) => {
    const parsed = parseContentDraft(body, "patch");
    if (!parsed.ok) return Promise.resolve({ status: 400, body: { error: parsed.error } });
    const expected = parseExpectedVersion(body);
    if (expected == null) return Promise.resolve({ status: 400, body: { error: "expectedVersion is required (the item's current version)" } });
    return patchItem(sql, c.req.param("id"), parsed.value, expected, agent, viaOf(auth));
  }));
app.post("/api/content/:id/stage", (c) => agentWrite(c, "content-stage", 120, (sql, agent, body, auth) => transitionItem(sql, c.req.param("id"), asObject(body), agent, viaOf(auth))));
app.post("/api/content/:id/archive", (c) => agentWrite(c, "content-archive", 60, (sql, agent, _body, auth) => setArchived(sql, c.req.param("id"), true, agent, viaOf(auth))));
app.post("/api/content/:id/restore", (c) => agentWrite(c, "content-archive", 60, (sql, agent, _body, auth) => setArchived(sql, c.req.param("id"), false, agent, viaOf(auth))));
app.post("/api/content/:id/duplicate", (c) => agentWrite(c, "content-create", 60, (sql, agent, _body, auth) => duplicateItem(sql, c.req.param("id"), agent, viaOf(auth))));
app.put("/api/content/:id/targets", (c) => agentWrite(c, "content-targets", 60, (sql, agent, body, auth) => setTargets(sql, c.req.param("id"), asObject(body), agent, viaOf(auth))));
app.post("/api/content/:id/links", (c) => agentWrite(c, "content-links", 60, (sql, agent, body, auth) => addLink(sql, c.req.param("id"), asObject(body), agent, viaOf(auth))));
app.delete("/api/content/:id/links/:ticket", (c) => agentWrite(c, "content-links", 60, (sql, agent, _body, auth) => removeLink(sql, c.req.param("id"), decodeURIComponent(c.req.param("ticket")), agent, viaOf(auth))));
app.post("/api/content/:id/publish-check", (c) => agentWrite(c, "content-publish-check", 60, (sql, agent, body, auth) => publishCheck(sql, c.req.param("id"), asObject(body), agent, viaOf(auth))));
}

export const CONTENT_TYPE_KEYS = CONTENT_TYPES.map((type) => type.key);
