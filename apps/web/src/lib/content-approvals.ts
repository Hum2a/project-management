/** Approvals, checklists and rights records on the web (PRJ-1840). */
export type TargetStatus = "approved" | "stale" | "changes_requested" | "rejected" | "missing";
export interface ChecklistLine { label: string; checked: boolean; stale: boolean; checkedBy: string | null; checkedAt: string | null }
export interface Approval {
  id: string; itemVersion: number; platformAccount: string; assetId: string | null; decision: "approved" | "changes_requested" | "rejected";
  note: string | null; decidedBy: string; via: string; decidedAt: string | null; revokedAt: string | null; revokedBy: string | null; revokeReason: string | null;
}
export interface RightsRecord {
  id: string; itemId: string | null; assetId: string | null; kind: string; decision: "allow" | "deny" | null; holder: string | null; terms: string | null;
  evidenceUrl: string | null; expiresOn: string | null; expired: boolean; recordedBy: string; via: string; createdAt: string | null; revokedAt: string | null;
}
export interface ApprovalsView {
  item: { id: string; title: string; type: string; stage: string; contentVersion: number };
  checklist: { review: ChecklistLine[]; rights: ChecklistLine[]; complete: boolean; missing: string[] };
  approvals: { targets: { platformAccount: string; status: TargetStatus; approval: Approval | null; reason: string }[]; ready: boolean; missing: string[] };
  history: Approval[]; rights: RightsRecord[]; ipDecision: "allow" | "deny" | null; blockers: string[]; canSchedule: boolean;
}
export interface ApprovalQueue {
  items: { id: string; title: string; type: string; typeLabel: string; contentVersion: number; owner: string | null; waitingSince: string | null; missing: string[]; ready: boolean; ipFlags: string[] }[];
}

export const STATUS_LABEL: Record<TargetStatus, string> = {
  approved: "Approved", stale: "Approved an older version", changes_requested: "Changes requested", rejected: "Rejected", missing: "Waiting for a decision",
};
export const STATUS_TONE: Record<TargetStatus, "success" | "warning" | "danger" | "neutral"> = {
  approved: "success", stale: "warning", changes_requested: "warning", rejected: "danger", missing: "neutral",
};
export const RIGHTS_KINDS: { key: string; label: string }[] = [
  { key: "licence", label: "Licence" }, { key: "permission", label: "Permission" }, { key: "original-work", label: "Original work declaration" },
  { key: "ip-decision", label: "IP decision (Humza)" }, { key: "takedown", label: "Takedown or complaint" }, { key: "other", label: "Other" },
];
export const rightsKindLabel = (key: string) => RIGHTS_KINDS.find((k) => k.key === key)?.label ?? key;

/** Types whose exports have a frame-rate minimum: their approvals name one file. */
export const VIDEO_TYPES = new Set(["animation", "reel", "long-video"]);

/** A short line for My Desk and the queue: who still needs to decide. */
export function waitingLine(missing: string[]): string {
  if (!missing.length) return "Approved for every platform: ready to schedule";
  return missing.length === 1 ? `Needs a decision for ${missing[0]}` : `Needs decisions for ${missing.length} platforms: ${missing.join(", ")}`;
}
