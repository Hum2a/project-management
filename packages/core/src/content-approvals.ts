/**
 * Approvals, review and rights checklists, and rights/IP records
 * (PRJ-1840, epic PRJ-1834).
 *
 * The rule this file exists for: nothing is scheduled or published without
 * an explicit recorded approval for that exact item version and platform
 * account. Approvals are made by a person, never by an agent; any edit to
 * the item makes earlier approvals and checks stale. Video approvals name
 * the exact file, and its frame rate must have been measured on that file
 * and meet the type's export minimum (the laggy-reel lesson, 18 Dec 2026).
 */
import { contentType, type ContentTypeDef } from "./content.ts";
import type { AssetMedia } from "./content-library.ts";

type Parse<T> = { ok: true; value: T } | { ok: false; error: string };
const asRecord = (input: unknown): Record<string, unknown> | null =>
  input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : null;
const short = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

export const APPROVAL_DECISIONS = ["approved", "changes_requested", "rejected"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];
export const DECISION_LABEL: Record<ApprovalDecision, string> = { approved: "Approved", changes_requested: "Changes requested", rejected: "Rejected" };

export const CHECK_LISTS = ["review", "rights"] as const;
export type CheckList = (typeof CHECK_LISTS)[number];

export const RIGHTS_RECORD_KINDS = ["licence", "permission", "original-work", "ip-decision", "takedown", "other"] as const;
export type RightsRecordKind = (typeof RIGHTS_RECORD_KINDS)[number];
export const RIGHTS_KIND_LABEL: Record<RightsRecordKind, string> = {
  licence: "Licence", permission: "Permission", "original-work": "Original work declaration", "ip-decision": "IP decision", takedown: "Takedown or complaint", other: "Other",
};

export const APPROVAL_LIMITS = { noteMax: 2000, termsMax: 4000, holderMax: 200 } as const;

/** Only a person signed in to Projects records approvals and IP decisions. */
export const PERSON_ONLY = "Only a person signed in to Projects can do this. Agents can ask by moving the item to Waiting for approval.";

export interface ApprovalInput { platformAccount: string; decision: ApprovalDecision; note: string | null; assetId: string | null; expectedVersion: number }

export function parseApprovalDecision(input: unknown): Parse<ApprovalInput> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  for (const key of Object.keys(body)) {
    if (!["platformAccount", "decision", "note", "assetId", "expectedVersion"].includes(key)) return { ok: false, error: `unknown field ${key}` };
  }
  const platformAccount = short(body.platformAccount, 80);
  if (!platformAccount) return { ok: false, error: "platformAccount is required: approvals are per platform account" };
  if (!APPROVAL_DECISIONS.includes(body.decision as ApprovalDecision)) return { ok: false, error: "decision must be approved, changes_requested or rejected" };
  const decision = body.decision as ApprovalDecision;
  const note = short(body.note, APPROVAL_LIMITS.noteMax);
  if (decision !== "approved" && !note) return { ok: false, error: "say what needs to change, or why it is rejected" };
  if (body.assetId != null && (typeof body.assetId !== "string" || !/^ASSET-\d+$/i.test(body.assetId))) return { ok: false, error: "assetId must look like ASSET-12" };
  if (!Number.isInteger(body.expectedVersion) || (body.expectedVersion as number) < 1) {
    return { ok: false, error: "expectedVersion is required: approvals are for the exact version you looked at" };
  }
  return { ok: true, value: { platformAccount, decision, note, assetId: body.assetId ? String(body.assetId).toUpperCase() : null, expectedVersion: body.expectedVersion as number } };
}

export function parseCheck(input: unknown): Parse<{ list: CheckList; label: string; checked: boolean }> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object with list, label and checked" };
  if (!CHECK_LISTS.includes(body.list as CheckList)) return { ok: false, error: "list must be review or rights" };
  const label = short(body.label, 300);
  if (!label) return { ok: false, error: "label is required" };
  if (typeof body.checked !== "boolean") return { ok: false, error: "checked must be true or false" };
  return { ok: true, value: { list: body.list as CheckList, label, checked: body.checked } };
}

export interface RightsRecordInput {
  kind: RightsRecordKind; decision: "allow" | "deny" | null; holder: string | null; terms: string | null; evidenceUrl: string | null;
  expiresOn: string | null; itemId: string | null; assetId: string | null;
}

export function parseRightsRecord(input: unknown): Parse<RightsRecordInput> {
  const body = asRecord(input);
  if (!body) return { ok: false, error: "send a JSON object" };
  for (const key of Object.keys(body)) {
    if (!["kind", "decision", "holder", "terms", "evidenceUrl", "expiresOn", "itemId", "assetId"].includes(key)) return { ok: false, error: `unknown field ${key}` };
  }
  if (!RIGHTS_RECORD_KINDS.includes(body.kind as RightsRecordKind)) return { ok: false, error: `kind must be one of ${RIGHTS_RECORD_KINDS.join(", ")}` };
  const kind = body.kind as RightsRecordKind;
  const decision = body.decision ?? null;
  if (decision !== null && decision !== "allow" && decision !== "deny") return { ok: false, error: "decision must be allow, deny or null" };
  if (kind === "ip-decision" && !decision) return { ok: false, error: "an IP decision says allow or deny" };
  const terms = short(body.terms, APPROVAL_LIMITS.termsMax);
  if (kind === "ip-decision" && !terms) return { ok: false, error: "say why, in terms: the archive and approvals show it" };
  const evidenceUrl = short(body.evidenceUrl, 2000);
  if (evidenceUrl) {
    try {
      const url = new URL(evidenceUrl);
      if (url.protocol !== "https:") return { ok: false, error: "evidenceUrl must be an https link" };
    } catch {
      return { ok: false, error: "evidenceUrl must be a link" };
    }
  }
  const expiresOn = short(body.expiresOn, 10);
  if (expiresOn && (!/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) || Number.isNaN(Date.parse(expiresOn)))) return { ok: false, error: "expiresOn must be a date like 2027-06-30" };
  const itemId = short(body.itemId, 40)?.toUpperCase() ?? null;
  const assetId = short(body.assetId, 40)?.toUpperCase() ?? null;
  if (!itemId && !assetId) return { ok: false, error: "a rights record belongs to an item (itemId) or a file (assetId)" };
  if (itemId && !/^CNT-\d+$/.test(itemId)) return { ok: false, error: "itemId must look like CNT-12" };
  if (assetId && !/^ASSET-\d+$/.test(assetId)) return { ok: false, error: "assetId must look like ASSET-12" };
  return { ok: true, value: { kind, decision: decision as "allow" | "deny" | null, holder: short(body.holder, APPROVAL_LIMITS.holderMax), terms, evidenceUrl, expiresOn, itemId, assetId } };
}

// ---- State ------------------------------------------------------------------

export interface CheckRecord { list: CheckList; label: string; itemVersion: number; checkedBy: string; checkedAt: string | null }
export interface ChecklistLine { label: string; checked: boolean; stale: boolean; checkedBy: string | null; checkedAt: string | null }
export interface ChecklistState { review: ChecklistLine[]; rights: ChecklistLine[]; complete: boolean; missing: string[] }

/** A check counts only for the item version it was made on; an edit makes it stale. */
export function checklistState(type: string, checks: CheckRecord[], itemVersion: number): ChecklistState {
  const def = contentType(type) ?? (contentType("other") as ContentTypeDef);
  const line = (list: CheckList) => (label: string): ChecklistLine => {
    const record = checks.find((c) => c.list === list && c.label === label);
    const current = Boolean(record && record.itemVersion === itemVersion);
    return { label, checked: current, stale: Boolean(record) && !current, checkedBy: record?.checkedBy ?? null, checkedAt: record?.checkedAt ?? null };
  };
  const review = def.reviewChecklist.map(line("review"));
  const rights = def.rightsChecklist.map(line("rights"));
  const missing = [...review, ...rights].filter((l) => !l.checked).map((l) => l.label);
  return { review, rights, complete: missing.length === 0, missing };
}

export interface ApprovalRecord {
  id: string; itemVersion: number; platformAccount: string; assetId: string | null; decision: ApprovalDecision; note: string | null;
  decidedBy: string; decidedAt: string | null; revokedAt: string | null;
}
export type TargetApprovalStatus = "approved" | "stale" | "changes_requested" | "rejected" | "missing";
export interface TargetApproval { platformAccount: string; status: TargetApprovalStatus; approval: ApprovalRecord | null; reason: string }
export interface ApprovalState { targets: TargetApproval[]; ready: boolean; missing: string[] }

/** Where each target stands; `ready` only when every target has a live approval for this exact version. */
export function approvalState(targets: string[], approvals: ApprovalRecord[], itemVersion: number): ApprovalState {
  const rows = targets.map((key): TargetApproval => {
    const latest = approvals.filter((a) => a.platformAccount === key && !a.revokedAt).sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt)))[0] ?? null;
    if (!latest) return { platformAccount: key, status: "missing", approval: null, reason: "No decision yet" };
    if (latest.decision !== "approved") return { platformAccount: key, status: latest.decision, approval: latest, reason: latest.note ?? "" };
    if (latest.itemVersion !== itemVersion) return { platformAccount: key, status: "stale", approval: latest, reason: `Approved version ${latest.itemVersion}; the item has changed since (now version ${itemVersion})` };
    return { platformAccount: key, status: "approved", approval: latest, reason: `Approved by ${latest.decidedBy}` };
  });
  const missing = rows.filter((r) => r.status !== "approved").map((r) => r.platformAccount);
  return { targets: rows, ready: rows.length > 0 && missing.length === 0, missing };
}

/** The approved, live approval for one account and version, if any. Used by the publish check. */
export function liveApproval(approvals: ApprovalRecord[], platformAccount: string, itemVersion: number): ApprovalRecord | null {
  const state = approvalState([platformAccount], approvals, itemVersion);
  return state.ready ? state.targets[0]!.approval : null;
}

export interface ApprovalGateInput {
  type: string; stage: string; rightsStatus: string; ipRisk: string; rightsOrigin: string;
  checklist: ChecklistState;
  ipDecision: "allow" | "deny" | null;
  asset: { id: string; kind: string; itemId: string | null; isCurrent: boolean; archivedAt: string | null; media: AssetMedia } | null;
}

/** The lowest frame rate this type's exports accept, or null when the type has no video presets. */
export function minimumFps(type: string): number | null {
  const presets = (contentType(type)?.exportPresets ?? []).filter((p) => p.minFps);
  return presets.length ? Math.min(...presets.map((p) => p.minFps!)) : null;
}

/** Why an approval cannot be recorded yet; empty when it can. Changes-requested and rejections are never gated. */
export function approvalBlockers(input: ApprovalGateInput, itemId: string): string[] {
  const out: string[] = [];
  if (input.stage !== "approval") out.push("Move the item to Waiting for approval first");
  if (!input.checklist.complete) out.push(`Finish the checklists for this version: ${input.checklist.missing.join("; ")}`);
  if (input.rightsStatus === "blocked") out.push("Rights are marked blocked");
  if (input.rightsStatus !== "cleared") out.push("Mark the rights cleared first");
  if ((input.ipRisk === "high" || input.rightsOrigin === "fan-inspired") && input.ipDecision !== "allow") {
    out.push(input.ipDecision === "deny" ? "Humza's IP decision says no" : "Needs Humza's IP decision (a rights record of kind ip-decision that says allow)");
  }
  const min = minimumFps(input.type);
  if (min != null) {
    const a = input.asset;
    if (!a) out.push("Name the exact file being approved (assetId): video approvals are for one file");
    else {
      if (a.itemId !== itemId) out.push(`${a.id} is not linked to this item`);
      if (a.archivedAt) out.push(`${a.id} is archived`);
      if (!a.isCurrent) out.push(`${a.id} is not the current version`);
      if (a.kind !== "video") out.push(`${a.id} is not a video`);
      else if (a.media.fpsMeasured == null) out.push(`Check the frame rate on ${a.id} itself first (record the measured fps and how)`);
      else if (a.media.fpsMeasured < min) out.push(`${a.id} measured ${a.media.fpsMeasured} fps; this type needs at least ${min} fps`);
    }
  }
  return out;
}
