/**
 * Approvals, checklist checks and rights/IP records (PRJ-1840, epic PRJ-1834).
 *
 * An approval is for one item content version and one platform account, and
 * only a person signed in to Projects can record one (agents over the API or
 * MCP are refused; they ask by moving the item to Waiting for approval).
 * Revoking keeps the row. Humza's IP decisions are rights records of kind
 * ip-decision, also person-only. Nothing here publishes anything.
 */
import {
  APPROVAL_DECISIONS, GENERATION_GATED_TYPES, PERSON_ONLY, approvalBlockers, approvalState, checklistState, liveApproval, parseApprovalDecision, parseCheck, parseRightsRecord,
  type AgentAuth, type ApprovalRecord, type CheckRecord,
} from "@pm/core";
import type { Hono } from "hono";
import { loadAsset } from "./content-library.ts";
import { generationApprovedFor, loadItem, recordEvent, viaOf, type ContentItem } from "./content.ts";
import { num, type Sql, text } from "./db.ts";
import type { Env } from "./env.ts";
import { agentWrite, dbJson } from "./http.ts";

type Via = ReturnType<typeof viaOf>;
const asRecord = (body: unknown): Record<string, unknown> => (body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {});
/** A person signed in to Projects in a browser; agents over the API or MCP never are. */
export const isPerson = (auth: Pick<AgentAuth, "via" | "person">) => auth.via === "session" && Boolean(auth.person);
const personName = (auth: AgentAuth, agent: string) => (agent === "humza" || !auth.person ? agent : (auth.person.name || auth.person.email || agent));

async function counter(sql: Sql, name: string): Promise<number> {
  const rows = await sql`INSERT INTO account_counters (name, value) VALUES (${name}, 1)
    ON CONFLICT (account_id, name) DO UPDATE SET value = account_counters.value + 1 RETURNING value`;
  return num(rows[0]?.value);
}

const approvalRow = (r: Record<string, unknown>): ApprovalRecord & { via: string; revokedBy: string | null; revokeReason: string | null } => ({
  id: String(r.id), itemVersion: num(r.item_version), platformAccount: String(r.platform_account), assetId: text(r.asset_id),
  decision: String(r.decision) as ApprovalRecord["decision"], note: text(r.note), decidedBy: String(r.decided_by), via: String(r.via),
  decidedAt: text(r.decided_at), revokedAt: text(r.revoked_at), revokedBy: text(r.revoked_by), revokeReason: text(r.revoke_reason),
});

export interface RightsRecord {
  id: string; itemId: string | null; assetId: string | null; kind: string; decision: "allow" | "deny" | null; holder: string | null; terms: string | null;
  evidenceUrl: string | null; expiresOn: string | null; expired: boolean; recordedBy: string; via: string; createdAt: string | null; revokedAt: string | null;
}
const rightsRow = (r: Record<string, unknown>): RightsRecord => {
  const expiresOn = text(r.expires_on)?.slice(0, 10) ?? null;
  return {
    id: String(r.id), itemId: text(r.item_id), assetId: text(r.asset_id), kind: String(r.kind), decision: (text(r.decision) as RightsRecord["decision"]),
    holder: text(r.holder), terms: text(r.terms), evidenceUrl: text(r.evidence_url), expiresOn, expired: Boolean(expiresOn && expiresOn < new Date().toISOString().slice(0, 10)),
    recordedBy: String(r.recorded_by), via: String(r.via), createdAt: text(r.created_at), revokedAt: text(r.revoked_at),
  };
};

export async function approvalsOf(sql: Sql, itemId: string) {
  return (await sql`SELECT * FROM content_approvals WHERE item_id = ${itemId} ORDER BY decided_at DESC`).map(approvalRow);
}
async function checksOf(sql: Sql, itemId: string): Promise<CheckRecord[]> {
  return (await sql`SELECT list, label, item_version, checked_by, checked_at FROM content_checks WHERE item_id = ${itemId}`)
    .map((r) => ({ list: String(r.list) as CheckRecord["list"], label: String(r.label), itemVersion: num(r.item_version), checkedBy: String(r.checked_by), checkedAt: text(r.checked_at) }));
}
async function rightsOf(sql: Sql, itemId: string, assetIds: string[] = []) {
  return (await sql`SELECT * FROM content_rights_records WHERE item_id = ${itemId} OR asset_id = ANY(${assetIds}) ORDER BY created_at DESC`).map(rightsRow);
}
/** Humza's latest live IP decision on the item: only a person records these. */
export function ipDecisionOf(records: RightsRecord[]): "allow" | "deny" | null {
  return records.find((r) => r.kind === "ip-decision" && r.itemId && !r.revokedAt && !r.expired)?.decision ?? null;
}
async function targetsOf(sql: Sql, itemId: string): Promise<string[]> {
  return (await sql`SELECT platform_account FROM content_targets WHERE item_id = ${itemId} ORDER BY platform_account`).map((r) => String(r.platform_account));
}

/** Where approvals stand for the item's current content version: used by the stage gate and the publish check. */
export async function approvalGate(sql: Sql, item: ContentItem) {
  const [targets, approvals] = await Promise.all([targetsOf(sql, item.id), approvalsOf(sql, item.id)]);
  return { state: approvalState(targets, approvals, item.contentVersion), approvals };
}
export async function publishInputs(sql: Sql, item: ContentItem, platformAccount: string) {
  const [approvals, rights] = await Promise.all([approvalsOf(sql, item.id), rightsOf(sql, item.id)]);
  const live = liveApproval(approvals, platformAccount, item.contentVersion);
  return { approval: live ? { version: live.itemVersion } : null, ipDecision: ipDecisionOf(rights), approvalId: live?.id ?? null };
}

export async function approvalsView(sql: Sql, item: ContentItem) {
  const assetIds = (await sql`SELECT id FROM content_assets WHERE item_id = ${item.id}`).map((r) => String(r.id));
  const [targets, approvals, checks, rights] = await Promise.all([targetsOf(sql, item.id), approvalsOf(sql, item.id), checksOf(sql, item.id), rightsOf(sql, item.id, assetIds)]);
  const checklist = checklistState(item.type, checks, item.contentVersion);
  const ipDecision = ipDecisionOf(rights);
  const blockers = approvalBlockers({ type: item.type, stage: item.stage, rightsStatus: item.rightsStatus, ipRisk: item.ipRisk, rightsOrigin: item.rightsOrigin, checklist, ipDecision, asset: null }, item.id)
    // The file is chosen per approval; the page names it when someone approves.
    .filter((b) => !b.startsWith("Name the exact file"));
  return {
    item: { id: item.id, title: item.title, type: item.type, stage: item.stage, contentVersion: item.contentVersion },
    checklist, approvals: approvalState(targets, approvals, item.contentVersion), history: approvals, rights, ipDecision,
    blockers, canSchedule: item.stage === "approval" && approvalState(targets, approvals, item.contentVersion).ready,
  };
}

async function setCheck(sql: Sql, ref: string, body: unknown, actor: string, via: Via) {
  const item = await loadItem(sql, ref);
  if (!item) return { status: 404, body: { error: "not found" } };
  const parsed = parseCheck(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const { list, label, checked } = parsed.value;
  const lines = checklistState(item.type, [], item.contentVersion)[list].map((l) => l.label);
  if (!lines.includes(label)) return { status: 400, body: { error: `"${label}" is not on the ${list} checklist for this type` } };
  if (checked) {
    await sql`INSERT INTO content_checks (item_id, list, label, item_version, checked_by) VALUES (${item.id}, ${list}, ${label}, ${item.contentVersion}, ${actor})
      ON CONFLICT (account_id, item_id, list, label) DO UPDATE SET item_version = EXCLUDED.item_version, checked_by = EXCLUDED.checked_by, checked_at = now()`;
  } else {
    await sql`DELETE FROM content_checks WHERE item_id = ${item.id} AND list = ${list} AND label = ${label}`;
  }
  await recordEvent(sql, { itemId: item.id, actor, via, action: checked ? "checked" : "unchecked", after: { list, label, version: item.contentVersion } });
  return { status: 200, body: await approvalsView(sql, item) };
}

/**
 * Humza's standing rule: generating an animation costs money, so a person
 * confirms before it starts (PRJ-1849). The confirmation covers the item's
 * current content version; a changed brief or script needs a fresh one.
 */
async function approveGeneration(sql: Sql, ref: string, body: unknown, actor: string, auth: AgentAuth) {
  const via = viaOf(auth);
  const item = await loadItem(sql, ref);
  if (!item) return { status: 404, body: { error: "not found" } };
  if (!GENERATION_GATED_TYPES.includes(item.type)) return { status: 400, body: { error: `${item.type} items do not need generation approval` } };
  if (!isPerson(auth)) {
    await recordEvent(sql, { itemId: item.id, actor, via, action: "generation_refused", note: "Only a person signed in to Projects can approve generation" });
    return { status: 403, body: { error: `${PERSON_ONLY} Generation is Humza's call.` } };
  }
  const raw = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const budget = raw.budgetPence;
  if (budget != null && (!Number.isInteger(budget) || (budget as number) < 0 || (budget as number) > 10_000_000)) return { status: 400, body: { error: "budgetPence must be a whole number of pence" } };
  const note = typeof raw.note === "string" && raw.note.trim() ? raw.note.trim().slice(0, 1000) : null;
  if (await generationApprovedFor(sql, item)) return { status: 200, body: { itemId: item.id, contentVersion: item.contentVersion, approved: true, duplicate: true } };
  await recordEvent(sql, { itemId: item.id, actor, via, action: "generation_approved", after: { contentVersion: item.contentVersion, budgetPence: budget ?? null }, note });
  return { status: 201, body: { itemId: item.id, contentVersion: item.contentVersion, approved: true, duplicate: false, approvedBy: actor, budgetPence: budget ?? null, note } };
}

async function decide(sql: Sql, ref: string, body: unknown, actor: string, auth: AgentAuth) {
  const via = viaOf(auth);
  const item = await loadItem(sql, ref);
  if (!item) return { status: 404, body: { error: "not found" } };
  if (!isPerson(auth)) {
    await recordEvent(sql, { itemId: item.id, actor, via, action: "approval_refused", note: "Only a person signed in to Projects can approve" });
    return { status: 403, body: { error: PERSON_ONLY } };
  }
  const parsed = parseApprovalDecision(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const input = parsed.value;
  if (input.expectedVersion !== item.contentVersion) {
    return { status: 409, body: { error: `the item changed since you looked (you saw version ${input.expectedVersion}, it is now ${item.contentVersion}); look again before deciding`, contentVersion: item.contentVersion } };
  }
  const targets = await targetsOf(sql, item.id);
  if (!targets.includes(input.platformAccount)) return { status: 400, body: { error: `${input.platformAccount} is not one of this item's platforms; add it first` } };
  if (input.decision === "approved") {
    const asset = input.assetId ? await loadAsset(sql, input.assetId) : null;
    if (input.assetId && !asset) return { status: 400, body: { error: `${input.assetId} not found` } };
    const [checks, rights] = await Promise.all([checksOf(sql, item.id), rightsOf(sql, item.id)]);
    const blockers = approvalBlockers({
      type: item.type, stage: item.stage, rightsStatus: item.rightsStatus, ipRisk: item.ipRisk, rightsOrigin: item.rightsOrigin,
      checklist: checklistState(item.type, checks, item.contentVersion), ipDecision: ipDecisionOf(rights),
      asset: asset ? { id: asset.id, kind: asset.kind, itemId: asset.itemId, isCurrent: asset.isCurrent, archivedAt: asset.archivedAt, media: asset.media } : null,
    }, item.id);
    if (blockers.length) return { status: 409, body: { error: `not ready to approve: ${blockers.join("; ")}`, blockers } };
  }
  const number = await counter(sql, "content-approval");
  const id = `APR-${number}`;
  const decidedBy = personName(auth, actor);
  const rows = await sql`INSERT INTO content_approvals (id, number, item_id, item_version, platform_account, asset_id, decision, note, decided_by, via)
    VALUES (${id}, ${number}, ${item.id}, ${item.contentVersion}, ${input.platformAccount}, ${input.assetId}, ${input.decision}, ${input.note}, ${decidedBy}, ${via}) RETURNING *`;
  await recordEvent(sql, { itemId: item.id, platformAccount: input.platformAccount, actor: decidedBy, via, action: `approval_${input.decision}`,
    after: { approval: id, version: item.contentVersion, asset: input.assetId }, note: input.note });
  return { status: 201, body: { approval: approvalRow(rows[0]!), view: await approvalsView(sql, item) } };
}

async function revokeApproval(sql: Sql, ref: string, approvalId: string, body: unknown, actor: string, via: Via) {
  const item = await loadItem(sql, ref);
  if (!item) return { status: 404, body: { error: "not found" } };
  const reason = typeof asRecord(body).reason === "string" ? String(asRecord(body).reason).trim().slice(0, 1000) : "";
  if (reason.length < 3) return { status: 400, body: { error: "say why the approval is withdrawn" } };
  const rows = await sql`UPDATE content_approvals SET revoked_at = now(), revoked_by = ${actor}, revoke_reason = ${reason}
    WHERE item_id = ${item.id} AND id = ${approvalId.toUpperCase()} AND revoked_at IS NULL RETURNING *`;
  if (!rows[0]) return { status: 404, body: { error: "not found" } };
  // Withdrawing is always allowed, for agents too: it can only stop a post.
  await recordEvent(sql, { itemId: item.id, platformAccount: String(rows[0].platform_account), actor, via, action: "approval_revoked", after: { approval: String(rows[0].id) }, note: reason });
  return { status: 200, body: { approval: approvalRow(rows[0]), view: await approvalsView(sql, item) } };
}

async function addRights(sql: Sql, body: unknown, actor: string, auth: AgentAuth) {
  const via = viaOf(auth);
  const parsed = parseRightsRecord(body);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const input = parsed.value;
  if (input.kind === "ip-decision" && !isPerson(auth)) return { status: 403, body: { error: `${PERSON_ONLY} IP decisions are Humza's.` } };
  const item = input.itemId ? await loadItem(sql, input.itemId) : null;
  if (input.itemId && !item) return { status: 400, body: { error: `${input.itemId} not found` } };
  if (input.kind === "ip-decision" && !item) return { status: 400, body: { error: "an IP decision is about an item (itemId)" } };
  const asset = input.assetId ? await loadAsset(sql, input.assetId) : null;
  if (input.assetId && !asset) return { status: 400, body: { error: `${input.assetId} not found` } };
  const number = await counter(sql, "content-rights");
  const id = `RR-${number}`;
  const recordedBy = personName(auth, actor);
  const rows = await sql`INSERT INTO content_rights_records (id, number, item_id, asset_id, kind, decision, holder, terms, evidence_url, expires_on, recorded_by, via)
    VALUES (${id}, ${number}, ${item?.id ?? null}, ${asset?.id ?? null}, ${input.kind}, ${input.decision}, ${input.holder}, ${input.terms}, ${input.evidenceUrl}, ${input.expiresOn}, ${recordedBy}, ${via}) RETURNING *`;
  await recordEvent(sql, { itemId: item?.id ?? null, assetId: asset?.id ?? null, actor: recordedBy, via, action: "rights_recorded",
    after: { record: id, kind: input.kind, decision: input.decision }, note: input.terms });
  return { status: 201, body: rightsRow(rows[0]!) };
}

async function revokeRights(sql: Sql, id: string, body: unknown, actor: string, auth: AgentAuth) {
  const via = viaOf(auth);
  const existing = (await sql`SELECT * FROM content_rights_records WHERE id = ${id.toUpperCase()}`)[0];
  if (!existing) return { status: 404, body: { error: "not found" } };
  if (String(existing.kind) === "ip-decision" && !isPerson(auth)) return { status: 403, body: { error: `${PERSON_ONLY} IP decisions are Humza's.` } };
  const reason = typeof asRecord(body).reason === "string" ? String(asRecord(body).reason).trim().slice(0, 1000) : "";
  if (reason.length < 3) return { status: 400, body: { error: "say why the record is withdrawn" } };
  const rows = await sql`UPDATE content_rights_records SET revoked_at = now(), revoked_by = ${actor} WHERE id = ${String(existing.id)} AND revoked_at IS NULL RETURNING *`;
  if (!rows[0]) return { status: 409, body: { error: "already withdrawn" } };
  await recordEvent(sql, { itemId: text(rows[0].item_id), assetId: text(rows[0].asset_id), actor, via, action: "rights_revoked", after: { record: String(rows[0].id) }, note: reason });
  return { status: 200, body: rightsRow(rows[0]) };
}

async function listRights(sql: Sql, query: Record<string, string | undefined>) {
  const item = query.item?.toUpperCase() ?? null;
  const asset = query.asset?.toUpperCase() ?? null;
  const kind = query.kind ?? null;
  const rows = await sql`SELECT * FROM content_rights_records
    WHERE (${item}::text IS NULL OR item_id = ${item}) AND (${asset}::text IS NULL OR asset_id = ${asset}) AND (${kind}::text IS NULL OR kind = ${kind})
      AND (${query.revoked === "include"} OR revoked_at IS NULL)
    ORDER BY created_at DESC LIMIT 200`;
  return { records: rows.map(rightsRow) };
}

/** Items waiting for a person's decision, for My Desk and the approvals queue. */
export async function approvalQueue(sql: Sql) {
  const items = await sql`SELECT * FROM content_items WHERE stage = 'approval' AND archived_at IS NULL ORDER BY priority DESC, updated_at LIMIT 50`;
  const out = [];
  for (const row of items) {
    const item = (await loadItem(sql, String(row.id)))!;
    const { state } = await approvalGate(sql, item);
    out.push({ id: item.id, title: item.title, type: item.type, typeLabel: item.typeLabel, contentVersion: item.contentVersion, owner: item.owner,
      waitingSince: item.updatedAt, missing: state.missing, ready: state.ready, ipFlags: item.ipFlags });
  }
  return { items: out, decisions: APPROVAL_DECISIONS };
}

export function registerContentApprovalRoutes(app: Hono<{ Bindings: Env }>) {
app.get("/api/content/approvals", (c) => dbJson(c, (sql) => approvalQueue(sql)));
app.get("/api/content/rights", (c) => dbJson(c, (sql) => listRights(sql, c.req.query())));
app.post("/api/content/rights", (c) => agentWrite(c, "content-rights", 60, (sql, agent, body, auth) => addRights(sql, body, agent, auth)));
app.post("/api/content/rights/:id/revoke", (c) => agentWrite(c, "content-rights", 60, (sql, agent, body, auth) => revokeRights(sql, c.req.param("id"), body, agent, auth)));
app.get("/api/content/:id/approvals", async (c) => {
  const response = await dbJson(c, async (sql) => {
      const item = await loadItem(sql, c.req.param("id"));
      return item ? approvalsView(sql, item) : { error: "not found" };
    });
    return response;
  });
app.post("/api/content/:id/generation-approval", (c) => agentWrite(c, "content-approve", 60, (sql, agent, body, auth) => approveGeneration(sql, c.req.param("id"), body, agent, auth)));
app.post("/api/content/:id/approvals", (c) => agentWrite(c, "content-approve", 60, (sql, agent, body, auth) => decide(sql, c.req.param("id"), body, agent, auth)));
app.post("/api/content/:id/approvals/:approval/revoke", (c) => agentWrite(c, "content-approve", 60, (sql, agent, body, auth) => revokeApproval(sql, c.req.param("id"), c.req.param("approval"), body, agent, viaOf(auth))));
app.put("/api/content/:id/checks", (c) => agentWrite(c, "content-checks", 120, (sql, agent, body, auth) => setCheck(sql, c.req.param("id"), body, agent, viaOf(auth))));
}
