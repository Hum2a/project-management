import type { Route } from "@playwright/test";
import { approvalState, checklistState, type ApprovalRecord, type CheckRecord } from "@pm/core";

/**
 * Canned approvals, checklists and rights records (PRJ-1840) for e2e, over
 * the content fixture's items. Stateful per page. The browser is a person,
 * so decisions are accepted here the way the Worker accepts a session.
 */
const now = "2026-12-21T12:00:00.000Z";
type Item = Record<string, unknown> & { id: string; stage: string; type: string; title: string };
type Rights = Record<string, unknown> & { id: string; itemId: string | null; kind: string; decision: string | null; revokedAt: string | null; expired: boolean };
export interface ApprovalsState { checks: Record<string, CheckRecord[]>; approvals: Record<string, (ApprovalRecord & Record<string, unknown>)[]>; rights: Rights[]; next: number }

export function newApprovalsState(): ApprovalsState {
  return { checks: {}, approvals: {}, rights: [], next: 1 };
}

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

export function fulfillApprovals(route: Route, path: string, state: ApprovalsState, items: Item[], targetsOf: (item: Item) => string[]): Promise<void> | null {
  const method = route.request().method();
  const body = () => JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
  const version = (it: Item) => Number(it.contentVersion ?? 1);
  const view = (it: Item) => {
    const checklist = checklistState(it.type, state.checks[it.id] ?? [], version(it));
    const history = state.approvals[it.id] ?? [];
    const approvals = approvalState(targetsOf(it), history, version(it));
    const rights = state.rights.filter((r) => r.itemId === it.id);
    const ipDecision = (rights.find((r) => r.kind === "ip-decision" && !r.revokedAt)?.decision ?? null) as "allow" | "deny" | null;
    const blockers = [
      ...(it.stage === "approval" ? [] : ["Move the item to Waiting for approval first"]),
      ...(checklist.complete ? [] : [`Finish the checklists for this version: ${checklist.missing.join("; ")}`]),
      ...(it.rightsStatus === "cleared" ? [] : ["Mark the rights cleared first"]),
    ];
    return { item: { id: it.id, title: it.title, type: it.type, stage: it.stage, contentVersion: version(it) }, checklist, approvals, history, rights, ipDecision, blockers,
      canSchedule: it.stage === "approval" && approvals.ready };
  };

  if (path === "/api/content/approvals" && method === "GET") {
    return json(route, { items: items.filter((i) => i.stage === "approval").map((i) => ({ id: i.id, title: i.title, type: i.type, typeLabel: String(i.typeLabel), contentVersion: version(i),
      owner: i.owner ?? null, waitingSince: now, missing: view(i).approvals.missing, ready: view(i).approvals.ready, ipFlags: i.ipFlags ?? [] })), decisions: ["approved", "changes_requested", "rejected"] });
  }
  if (path === "/api/content/rights" && method === "GET") return json(route, { records: state.rights });
  if (path === "/api/content/rights" && method === "POST") {
    const b = body();
    const record: Rights = { id: `RR-${state.next++}`, itemId: (b.itemId as string) ?? null, assetId: null, kind: String(b.kind), decision: (b.decision as string) ?? null,
      holder: (b.holder as string) ?? null, terms: (b.terms as string) ?? null, evidenceUrl: (b.evidenceUrl as string) ?? null, expiresOn: (b.expiresOn as string) ?? null,
      expired: false, recordedBy: "humza", via: "ui", createdAt: now, revokedAt: null };
    state.rights.unshift(record);
    return json(route, record, 201);
  }
  const rr = path.match(/^\/api\/content\/rights\/([^/]+)\/revoke$/);
  if (rr && method === "POST") {
    const record = state.rights.find((r) => r.id === decodeURIComponent(rr[1]!));
    if (!record) return json(route, { error: "not found" }, 404);
    record.revokedAt = now;
    return json(route, record);
  }

  const m = path.match(/^\/api\/content\/([^/]+)\/(approvals|checks)(?:\/([^/]+)\/revoke)?$/);
  if (!m) return null;
  const ref = decodeURIComponent(m[1]!);
  const it = items.find((i) => i.id === ref) ?? (ref === ":id" ? items[0] : undefined);
  if (!it) return json(route, { error: "not found" }, 404);
  if (m[2] === "checks" && method === "PUT") {
    const b = body();
    const list = (state.checks[it.id] ??= []).filter((c) => !(c.list === b.list && c.label === b.label));
    if (b.checked) list.push({ list: b.list as CheckRecord["list"], label: String(b.label), itemVersion: version(it), checkedBy: "humza", checkedAt: now });
    state.checks[it.id] = list;
    return json(route, view(it));
  }
  if (m[2] === "approvals" && m[3] && method === "POST") {
    const approval = (state.approvals[it.id] ?? []).find((a) => a.id === decodeURIComponent(m[3]!));
    if (!approval) return json(route, { error: "not found" }, 404);
    Object.assign(approval, { revokedAt: now, revokedBy: "humza", revokeReason: String(body().reason ?? "") });
    return json(route, { approval, view: view(it) });
  }
  if (m[2] === "approvals" && method === "GET") return json(route, view(it));
  if (m[2] === "approvals" && method === "POST") {
    const b = body();
    if (b.decision === "approved" && view(it).blockers.length) return json(route, { error: `not ready to approve: ${view(it).blockers.join("; ")}` }, 409);
    const approval = { id: `APR-${state.next++}`, itemVersion: version(it), platformAccount: String(b.platformAccount), assetId: (b.assetId as string) ?? null,
      decision: b.decision as ApprovalRecord["decision"], note: (b.note as string) ?? null, decidedBy: "humza", via: "ui", decidedAt: now, revokedAt: null, revokedBy: null, revokeReason: null };
    (state.approvals[it.id] ??= []).unshift(approval);
    return json(route, { approval, view: view(it) }, 201);
  }
  return null;
}
