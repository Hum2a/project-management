import type { Route } from "@playwright/test";
import { buildExportPackage, captionProblems, checkPostUrl, fullText, liveApproval, type CaptionInput } from "@pm/core";
import type { ApprovalsState } from "./content-approvals-fixture";

/**
 * Canned captions, export packages and manual publish (PRJ-1841) for e2e,
 * over the content fixture's items and the approvals fixture's decisions.
 */
const now = "2026-12-21T12:00:00.000Z";
type Item = Record<string, unknown> & { id: string; stage: string; type: string; title: string };
export interface PublishingState { captions: Record<string, CaptionInput & { updatedBy: string; updatedAt: string }>; publications: Record<string, unknown>[]; posted: Record<string, string>; next: number }

export function newPublishingState(): PublishingState {
  return { captions: {}, publications: [], posted: {}, next: 1 };
}

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
const PLATFORM: Record<string, { platform: string; handle: string }> = { "instagram-bounceyballer": { platform: "instagram", handle: "bounceyballer" } };

export function fulfillPublishing(route: Route, path: string, state: PublishingState, approvals: ApprovalsState, items: Item[], targetsOf: (item: Item) => string[]): Promise<void> | null {
  const m = path.match(/^\/api\/content\/([^/]+)\/(publishing|captions|package|publish)(?:\/([^/]+))?$/);
  if (!m) return null;
  const method = route.request().method();
  const body = () => JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
  const ref = decodeURIComponent(m[1]!);
  const it = items.find((i) => i.id === ref) ?? (ref === ":id" ? items[0] : undefined);
  if (!it) return json(route, { error: "not found" }, 404);
  const version = () => Number(it.contentVersion ?? 1);
  const keyOf = (account: string) => `${it.id}:${account}`;
  const view = () => ({
    item: { id: it.id, title: it.title, stage: it.stage, contentVersion: version(), aiGenerated: (it.aiGenerated as boolean | null) ?? null },
    targets: targetsOf(it).map((account) => {
      const caption = state.captions[keyOf(account)] ?? null;
      const p = PLATFORM[account] ?? { platform: "other", handle: account };
      return { platformAccount: account, ...p, publishState: state.posted[keyOf(account)] ? "published" : "planned", postUrl: state.posted[keyOf(account)] ?? null,
        caption: caption ? { ...caption, fullText: fullText(caption) } : null,
        problems: caption ? captionProblems(p.platform, caption, { aiGenerated: it.aiGenerated as boolean | null }) : ["No caption written yet"] };
    }),
    publications: state.publications.filter((p) => p.itemId === it.id),
  });
  const account = m[3] ? decodeURIComponent(m[3]) : (m[2] === "publish" ? String(body().platformAccount ?? "") : "");
  if (m[2] === "publishing" && method === "GET") return json(route, view());
  if ((m[2] === "captions" || m[2] === "package" || m[2] === "publish") && account !== ":id" && !targetsOf(it).includes(account)) {
    return json(route, { error: `${account} is not one of this item's platforms` }, m[2] === "package" ? 404 : 400);
  }
  if (m[2] === "captions" && method === "PUT") {
    const b = body();
    state.captions[keyOf(account)] = { text: String(b.text ?? ""), title: (b.title as string) ?? null, hashtags: (b.hashtags as string[]) ?? [], altText: (b.altText as string) ?? null,
      aiLabel: b.aiLabel === true, updatedBy: "humza", updatedAt: now };
    it.contentVersion = version() + 1;
    return json(route, view());
  }
  const p = PLATFORM[account] ?? { platform: "other", handle: account };
  const approval = liveApproval(approvals.approvals[it.id] ?? [], account, version());
  if (m[2] === "package" && method === "GET") {
    return json(route, buildExportPackage({ item: { id: it.id, title: it.title, type: it.type, contentVersion: version(), aiGenerated: (it.aiGenerated as boolean | null) ?? null },
      account: { key: account, ...p, aiDisclosureRequired: false }, caption: state.captions[keyOf(account)] ?? null, file: null,
      approval: approval ? { id: approval.id, itemVersion: approval.itemVersion, decidedBy: approval.decidedBy } : null, checklistComplete: false }));
  }
  if (m[2] === "publish" && method === "POST") {
    const url = checkPostUrl(p.platform, String(body().postUrl ?? ""));
    if (!url.ok) return json(route, { error: url.error }, 400);
    if (!approval) return json(route, { error: "not allowed to publish: No recorded approval for this version and platform. Scheduling is not approval." }, 409);
    const publication = { id: `PUB-${state.next++}`, itemId: it.id, platformAccount: account, itemVersion: version(), approvalId: approval.id, assetId: null, postUrl: url.value, postedBy: "humza", via: "ui", postedAt: now, note: null };
    state.publications.unshift(publication);
    state.posted[keyOf(account)] = url.value;
    return json(route, { publication, duplicate: false, view: view() }, 201);
  }
  return null;
}
