/**
 * Content management view helpers (PRJ-1834 phase 2). Pure: request bodies,
 * grouping and labels live here so views stay thin and testable. The rules
 * themselves come from @pm/core (one source of truth with the Worker).
 */
import {
  CONTENT_FLOW_STAGES,
  CONTENT_SIDE_STAGES,
  CONTENT_STAGE_LABELS,
  CONTENT_TYPES,
  APPROVAL_GATED_STAGES,
  type ContentStage,
} from "@pm/core";

export interface ContentBlocker { kind: string; note: string; ref: string | null }
export interface ContentItem {
  id: string; number: number; slug: string; title: string; type: string; typeLabel: string;
  stage: ContentStage; resumeStage: ContentStage | null; nextStage: string | null;
  blocker: ContentBlocker | null; stageReason: string | null; summary: string | null;
  projectId: string | null; series: string | null; owner: string | null; assignees: string[];
  priority: number; dueAt: string | null; timezone: string; language: string;
  tags: string[]; topics: string[]; franchises: string[]; characters: string[]; collaborators: string[];
  rightsOrigin: string; rightsStatus: string; ipRisk: string; ipFlags: string[]; licenceNotes: string | null;
  aiGenerated: boolean | null; parentId: string | null; metadata: Record<string, unknown>;
  version: number; contentVersion: number; createdBy: string; createdAt: string | null; updatedAt: string | null; archivedAt: string | null;
}
export interface ContentTarget { platformAccount: string; platform: string; handle: string; label: string | null; publishState: string; postUrl: string | null; updatedAt: string | null; warnings: string[] }
export interface ContentEvent { id: string; actor: string; via: string; action: string; before: unknown; after: unknown; note: string | null; at: string | null }
export interface ContentDetail {
  item: ContentItem; targets: ContentTarget[];
  links: { ticket: string; createdBy: string; createdAt: string | null; url: string | null }[];
  children: { id: string; title: string; type: string; stage: string }[];
  /** Library assets linked to this item (PRJ-1837). Optional so older cached responses still render. */
  assets?: { id: string; title: string; kind: string; storage: string; isCurrent: boolean; isFinal: boolean; createdAt: string | null }[];
  events: ContentEvent[]; checklists: { review: string[]; rights: string[] };
}
export interface ContentList { items: ContentItem[]; total: number; limit: number; offset: number }
export interface ContentSummary {
  total: number; byStage: Record<string, number>; byType: Record<string, number>;
  needsApproval: number; blocked: number; onHold: number; dueWithinWeek: number;
  scheduledThisWeek: number | null; publishFailures: number | null; costThisMonth: number | null;
  recent: { itemId: string | null; title: string | null; actor: string; via: string; action: string; note: string | null; at: string | null }[];
}
export interface PlatformRules {
  allowedTypes: string[]; blockedActors: string[]; allowedActors: string[]; maxPostsPerDay: number | null;
  minMinutesBetweenPosts: number | null; quietHours: { start: string; end: string } | null; aiDisclosureRequired: boolean; notes: string | null;
}
export interface SystemRule { id: string; actors: string[]; platform: string; handle: string; types: string[]; seriesMatch: string | null; reason: string; decidedBy: string; decidedOn: string }
export interface PlatformAccount {
  key: string; platform: string; handle: string; label: string | null; owner: string | null; purpose: string | null;
  rules: PlatformRules; credentialRef: string | null; connection: string; connectionCheckedAt: string | null;
  systemRules: SystemRule[]; createdAt: string | null; updatedAt: string | null; archivedAt: string | null;
}
export interface PlatformAccounts { accounts: PlatformAccount[]; systemRules: SystemRule[] }
export interface PublishCheck { item: string; platformAccount: string; actor: string; allowed: boolean; blocks: { rule: string; reason: string; system: boolean }[]; warnings: string[]; systemRuleHit: string | null }

export const STAGE_LABEL = (stage: string): string => (CONTENT_STAGE_LABELS as Record<string, string>)[stage] ?? stage;
export const TYPE_OPTIONS = CONTENT_TYPES.map((type) => ({ value: type.key, label: type.label }));
export const typeDef = (key: string) => CONTENT_TYPES.find((type) => type.key === key) ?? null;

/** Board columns: the flow up to analytics, then one "Stuck" column for side states. */
export const BOARD_COLUMNS: { key: string; label: string; stages: string[] }[] = [
  ...CONTENT_FLOW_STAGES.filter((stage) => stage !== "archived").map((stage) => ({ key: stage, label: STAGE_LABEL(stage), stages: [stage as string] })),
  { key: "stuck", label: "Blocked, on hold or stopped", stages: [...CONTENT_SIDE_STAGES] },
];

export function groupByColumn(items: ContentItem[]): { key: string; label: string; items: ContentItem[] }[] {
  return BOARD_COLUMNS.map((column) => ({ ...column, items: items.filter((item) => column.stages.includes(item.stage)) }));
}

export type StageTone = "neutral" | "info" | "success" | "warning" | "danger";
export function stageTone(stage: string): StageTone {
  if (stage === "blocked" || stage === "rejected") return "danger";
  if (stage === "on_hold" || stage === "approval") return "warning";
  if (stage === "published" || stage === "analytics") return "success";
  if (stage === "cancelled" || stage === "archived") return "neutral";
  return "info";
}

export const isGated = (stage: string | null): boolean => stage != null && (APPROVAL_GATED_STAGES as readonly string[]).includes(stage);

/** Earlier stages in this type's pipeline (send-back targets), newest first. */
export function earlierStages(item: Pick<ContentItem, "type" | "stage" | "resumeStage">): string[] {
  const stages = (typeDef(item.type)?.stages ?? []) as string[];
  const from = (CONTENT_FLOW_STAGES as readonly string[]).includes(item.stage) ? item.stage : item.resumeStage;
  const index = from ? stages.indexOf(from) : -1;
  return index <= 0 ? [] : stages.slice(0, index).reverse();
}

/** Splits "a, b,  c" into a clean, de-duplicated list. */
export function splitList(value: string): string[] {
  return [...new Set(value.split(/[,\n]/).map((part) => part.trim()).filter(Boolean))];
}

export interface ContentListFilters { stage: string; type: string; q: string; owner: string; archived: "hide" | "only" | "include" }
/** The list query string (no leading ?). */
export function contentListQuery(filters: ContentListFilters): string {
  const params = new URLSearchParams();
  if (filters.stage && filters.stage !== "all") params.set("stage", filters.stage);
  if (filters.type && filters.type !== "all") params.set("type", filters.type);
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.owner) params.set("owner", filters.owner);
  if (filters.archived !== "hide") params.set("archived", filters.archived);
  params.set("limit", "200");
  return params.toString();
}

/**
 * The PATCH body for an edit form: only the fields that changed, plus the
 * version the person was looking at, so a concurrent edit is a clear 409.
 */
export function editBody(item: ContentItem, form: Record<string, string>): Record<string, unknown> | null {
  const body: Record<string, unknown> = {};
  const text = (key: keyof ContentItem, value: string | undefined) => {
    if (value === undefined) return;
    const next = value.trim() || null;
    if ((item[key] ?? null) !== next) body[key] = next;
  };
  if (form.title !== undefined && form.title.trim() && form.title.trim() !== item.title) body.title = form.title.trim();
  text("summary", form.summary);
  text("series", form.series);
  text("owner", form.owner);
  text("licenceNotes", form.licenceNotes);
  for (const key of ["tags", "characters", "franchises", "assignees"] as const) {
    if (form[key] === undefined) continue;
    const next = splitList(form[key]);
    if (next.join("\n") !== item[key].join("\n")) body[key] = next;
  }
  for (const key of ["rightsOrigin", "rightsStatus", "ipRisk"] as const) {
    if (form[key] !== undefined && form[key] !== item[key]) body[key] = form[key];
  }
  if (form.aiGenerated !== undefined) {
    const next = form.aiGenerated === "yes" ? true : form.aiGenerated === "no" ? false : null;
    if (next !== item.aiGenerated) body.aiGenerated = next;
  }
  const metadata = { ...item.metadata };
  let metaChanged = false;
  for (const [key, value] of Object.entries(form)) {
    if (!key.startsWith("meta.")) continue;
    const field = key.slice(5);
    const def = [...(typeDef(item.type)?.requiredFields ?? []), ...(typeDef(item.type)?.optionalFields ?? [])].find((f) => f.key === field);
    const raw = value.trim();
    const next = raw === "" ? undefined : def?.kind === "number" && Number.isFinite(Number(raw)) ? Number(raw) : def?.kind === "list" ? splitList(raw) : raw;
    const prev = metadata[field];
    if (JSON.stringify(prev ?? null) !== JSON.stringify(next ?? null)) {
      metaChanged = true;
      if (next === undefined) delete metadata[field];
      else metadata[field] = next;
    }
  }
  if (metaChanged) body.metadata = metadata;
  if (!Object.keys(body).length) return null;
  return { ...body, expectedVersion: item.version };
}

const ACTION_LABELS: Record<string, string> = {
  created: "Created", edited: "Edited", stage: "Moved", archived: "Archived", restored: "Restored",
  duplicated: "Duplicated", targets: "Changed targets", linked: "Linked a ticket", unlinked: "Removed a ticket link",
  publish_check: "Checked publishing", rule_blocked: "Stopped by a system rule",
};
export function describeEvent(event: ContentEvent): string {
  const label = ACTION_LABELS[event.action] ?? event.action;
  if (event.action === "stage") {
    const before = (event.before as { stage?: string } | null)?.stage;
    const after = (event.after as { stage?: string } | null)?.stage;
    return `${label} from ${STAGE_LABEL(before ?? "?")} to ${STAGE_LABEL(after ?? "?")}`;
  }
  if (event.action === "edited" && event.after && typeof event.after === "object") return `${label} ${Object.keys(event.after).join(", ")}`;
  return label;
}

export const VIA_LABEL: Record<string, string> = { ui: "in the app", api: "through the API", mcp: "through MCP", system: "by the system" };
