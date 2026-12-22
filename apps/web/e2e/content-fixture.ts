import type { Route } from "@playwright/test";
import { fulfillCharacters, newCharacterState, type CharacterState } from "./content-characters-fixture";
import { fulfillTakes, newTakesState, type TakesState } from "./content-takes-fixture";
import { fulfillApprovals, newApprovalsState, type ApprovalsState } from "./content-approvals-fixture";
import { fulfillPublishing, newPublishingState, type PublishingState } from "./content-publishing-fixture";
import { fulfillPlanning, newPlanningState, type PlanningState } from "./content-planning-fixture";
import { fulfillCosts, newCostsState, type CostsState } from "./content-costs-fixture";
import { fulfillAnalytics, newAnalyticsState, type AnalyticsState } from "./content-analytics-fixture";
import { fulfillLibrary, itemAssets, newLibraryState, type LibraryState } from "./content-library-fixture";

/**
 * Canned content management API (PRJ-1834 phase 2). Small and stateful per
 * page so the e2e test can walk a real flow: create, move, block, check.
 * Rules mirror the Worker only as far as the UI needs to show them.
 */
const now = "2026-12-21T12:00:00.000Z";
const flow = ["idea", "brief", "script", "production", "review", "edit", "caption", "approval", "scheduled"];
const turtwigRule = {
  id: "turtwig-bounce-instagram", actors: ["muse"], platform: "instagram", handle: "bounceyballer",
  types: ["reel", "animation", "long-video"], seriesMatch: "bounce",
  reason: "Turtwig must never upload Bounce Reels to Instagram @bounceyballer (a laggy ~10fps reel was posted).",
  decidedBy: "humza", decidedOn: "2026-12-18",
};
const rules = { allowedTypes: [], blockedActors: [], allowedActors: [], maxPostsPerDay: null, minMinutesBetweenPosts: null, quietHours: null, aiDisclosureRequired: false, notes: null };

type Item = Record<string, unknown> & { id: string; stage: string; version: number; title: string; type: string };
interface State { items: Item[]; events: Record<string, unknown>[]; accounts: Record<string, unknown>[]; next: number; library: LibraryState; characters: CharacterState; takes: TakesState; approvals: ApprovalsState; publishing: PublishingState; planning: PlanningState; costs: CostsState; analytics: AnalyticsState }

function item(id: string, title: string, stage: string, over: Record<string, unknown> = {}): Item {
  const index = flow.indexOf(stage);
  return {
    id, number: Number(id.slice(4)), slug: title.toLowerCase().replace(/\W+/g, "-"), title, type: "animation", typeLabel: "AI animation",
    stage, resumeStage: null, nextStage: index >= 0 ? flow[index + 1] ?? null : null, blocker: null, stageReason: null, summary: null,
    projectId: null, series: null, owner: "humza", assignees: [], priority: 0, dueAt: null, timezone: "Europe/London", language: "en",
    tags: [], topics: [], franchises: [], characters: ["Water hero"], collaborators: [], rightsOrigin: "ai-generated", rightsStatus: "unchecked",
    ipRisk: "low", ipFlags: [], licenceNotes: null, aiGenerated: true, parentId: null, metadata: { provider: "Kling" },
    version: 1, createdBy: "claude", createdAt: now, updatedAt: now, archivedAt: null, ...over,
  };
}

const states = new WeakMap<object, State>();
function stateFor(route: Route): State {
  const key = (route.request() as unknown as { frame?: () => { page: () => object } }).frame?.().page?.() ?? globalThis;
  let state = states.get(key);
  if (!state) {
    state = {
      items: [
        item("CNT-1", "Moonlit ruins duel", "production"),
        item("CNT-2", "Bounce reel 12", "review", { type: "reel", typeLabel: "Reel or short", series: "Bounce Reels", owner: "muse" }),
        item("CNT-3", "Fan tribute short", "blocked", { resumeStage: "brief", nextStage: null, blocker: { kind: "rights", note: "Needs a rights decision", ref: null },
          rightsOrigin: "fan-inspired", ipRisk: "medium", franchises: ["Pokémon"], ipFlags: ["Draws on Pokémon: needs a human rights decision before approval"] }),
      ],
      events: [{ id: "e1", itemId: "CNT-1", title: "Moonlit ruins duel", actor: "claude", via: "mcp", action: "created", before: null, after: null, note: null, at: now }],
      accounts: [{ key: "instagram-bounceyballer", platform: "instagram", handle: "bounceyballer", label: "Bounce", owner: "humza", purpose: "Bounce Reels",
        rules, credentialRef: null, connection: "manual", connectionCheckedAt: null, systemRules: [turtwigRule], createdAt: now, updatedAt: now, archivedAt: null }],
      next: 4,
      library: newLibraryState(),
      characters: newCharacterState(),
      takes: newTakesState(),
      approvals: newApprovalsState(),
      publishing: newPublishingState(),
      planning: newPlanningState(),
      costs: newCostsState(),
      analytics: newAnalyticsState(),
    };
    states.set(key, state);
  }
  return state;
}

function detail(state: State, it: Item) {
  return {
    item: it,
    targets: it.id === "CNT-2" ? [{ platformAccount: "instagram-bounceyballer", platform: "instagram", handle: "bounceyballer", label: "Bounce", publishState: "draft", postUrl: null, updatedAt: now,
      warnings: ["System rule: muse can never post to instagram @bounceyballer"] }] : [],
    links: [], children: [], assets: itemAssets(state.library, it.id),
    events: state.events.filter((e) => e.itemId === it.id),
    checklists: { review: ["Plays smoothly at the target frame rate", "No warped faces, hands or text"], rights: ["Provider terms allow this use"] },
  };
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

export function fulfillContent(route: Route, path: string): Promise<void> | null {
  if (!path.startsWith("/api/content")) return null;
  const method = route.request().method();
  const state = stateFor(route);
  const body = () => JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
  const takes = fulfillTakes(route, path, state.takes, state.library);
  if (takes) return takes;
  const targetsOf = (it: Item) => (it.id === "CNT-2" ? ["instagram-bounceyballer"] : []);
  const approvals = fulfillApprovals(route, path, state.approvals, state.items, targetsOf);
  if (approvals) return approvals;
  const publishing = fulfillPublishing(route, path, state.publishing, state.approvals, state.items, targetsOf);
  if (publishing) return publishing;
  const planning = fulfillPlanning(route, path, state.planning, state.items);
  if (planning) return planning;
  const costs = fulfillCosts(route, path, state.costs);
  if (costs) return costs;
  const analytics = fulfillAnalytics(route, path, state.analytics);
  if (analytics) return analytics;
  const characters = fulfillCharacters(route, path, state.characters, state.library);
  if (characters) return characters;
  const library = fulfillLibrary(route, path, state.library);
  if (library) return library;
  const log = (it: Item, action: string, extra: Record<string, unknown> = {}) =>
    state.events.unshift({ id: `e${state.events.length + 1}`, itemId: it.id, title: it.title, actor: "claude", via: "ui", action, before: null, after: null, note: null, at: now, ...extra });

  if (path === "/api/content/summary") {
    const live = state.items.filter((i) => !i.archivedAt);
    return json(route, { total: live.length, byStage: {}, byType: {}, needsApproval: live.filter((i) => i.stage === "approval").length,
      blocked: live.filter((i) => i.stage === "blocked").length, onHold: 0, dueWithinWeek: 0, scheduledThisWeek: null, publishFailures: null, costThisMonth: null,
      recent: state.events.slice(0, 10).map((e) => ({ itemId: e.itemId, title: e.title, actor: e.actor, via: e.via, action: e.action, note: e.note, at: e.at })) });
  }
  if (path === "/api/content/platform-accounts" && method === "GET") return json(route, { accounts: state.accounts, systemRules: [turtwigRule] });
  if (path === "/api/content/platform-accounts" && method === "POST") {
    const b = body();
    const account = { key: `${b.platform}-${b.handle}`, platform: b.platform, handle: b.handle, label: b.label ?? null, owner: b.owner ?? null, purpose: b.purpose ?? null,
      rules: { ...rules, ...(b.rules as object) }, credentialRef: null, connection: "unknown", connectionCheckedAt: null, systemRules: [], createdAt: now, updatedAt: now, archivedAt: null };
    state.accounts.push(account);
    return json(route, account, 201);
  }
  const accountMatch = path.match(/^\/api\/content\/platform-accounts\/([^/]+)$/);
  if (accountMatch && method === "PATCH") {
    const account = state.accounts.find((a) => a.key === accountMatch[1]);
    if (!account) return json(route, { error: "not found" }, 404);
    Object.assign(account, body(), { updatedAt: new Date().toISOString() });
    return json(route, account);
  }
  if (path === "/api/content" && method === "GET") {
    const url = new URL(route.request().url());
    const stage = url.searchParams.get("stage");
    const q = url.searchParams.get("q")?.toLowerCase();
    const items = state.items.filter((i) => !i.archivedAt && (!stage || i.stage === stage) && (!q || i.title.toLowerCase().includes(q)));
    return json(route, { items, total: items.length, limit: 200, offset: 0 });
  }
  if (path === "/api/content" && method === "POST") {
    const b = body();
    const it = item(`CNT-${state.next++}`, String(b.title), "idea", { type: b.type ?? "other", owner: b.owner ?? null, characters: b.characters ?? [], metadata: {} });
    state.items.push(it);
    log(it, "created");
    return json(route, detail(state, it), 201);
  }
  const m = path.match(/^\/api\/content\/([^/]+)(?:\/(stage|archive|restore|duplicate|targets|links|publish-check|generation-approval))?/);
  // The contract test probes the literal ":id" path.
  const it = m ? state.items.find((i) => i.id === m[1]) ?? (m[1] === ":id" ? state.items[0] : undefined) : undefined;
  if (!m) return json(route, { error: "not found" }, 404);
  if (!it) return json(route, { error: "not found" }, 404);
  if (!m[2] && method === "GET") return json(route, detail(state, it));
  if (!m[2] && method === "PATCH") {
    const { expectedVersion, ...changes } = body();
    if (expectedVersion !== it.version) return json(route, { error: `someone else changed this item (now version ${it.version}); reload and try again` }, 409);
    Object.assign(it, changes, { version: it.version + 1 });
    log(it, "edited", { after: changes });
    return json(route, detail(state, it));
  }
  if (m[2] === "generation-approval" && method === "POST") {
    log(it, "generation_approved", { after: { contentVersion: it.version } });
    return json(route, { itemId: it.id, contentVersion: it.version, approved: true, duplicate: false, approvedBy: "humza", budgetPence: null, note: null }, 201);
  }
  if (m[2] === "stage") {
    const b = body();
    const to = String(b.to);
    if (["scheduled", "publishing", "published"].includes(to)) return json(route, { error: "Needs a recorded approval first" }, 409);
    const before = it.stage;
    if (to === "blocked") Object.assign(it, { resumeStage: before, blocker: { ...(b.blocker as object), ref: null }, nextStage: null });
    else Object.assign(it, { blocker: null, resumeStage: to === "on_hold" ? before : null, nextStage: flow[flow.indexOf(to) + 1] ?? null, stageReason: b.reason ?? null });
    Object.assign(it, { stage: to, version: it.version + 1 });
    log(it, "stage", { before: { stage: before }, after: { stage: to }, note: b.reason ?? null });
    return json(route, detail(state, it));
  }
  if (m[2] === "archive" || m[2] === "restore") {
    Object.assign(it, { archivedAt: m[2] === "archive" ? now : null, version: it.version + 1 });
    log(it, m[2] === "archive" ? "archived" : "restored");
    return json(route, detail(state, it));
  }
  if (m[2] === "duplicate") {
    const copy = { ...it, id: `CNT-${state.next++}`, title: `${it.title} (copy)`, stage: "idea", nextStage: "brief", version: 1, rightsStatus: "unchecked" };
    state.items.push(copy);
    log(copy, "duplicated");
    return json(route, detail(state, copy), 201);
  }
  if (m[2] === "targets" || m[2] === "links") return json(route, detail(state, it));
  if (m[2] === "publish-check") {
    const blocked = it.id === "CNT-2";
    log(it, blocked ? "rule_blocked" : "publish_check", { note: blocked ? "System rule turtwig-bounce-instagram stopped muse" : null });
    return json(route, { item: it.id, platformAccount: String(body().platformAccount), actor: "claude", allowed: false,
      blocks: [{ rule: "approval-required", reason: "Nothing publishes without a recorded approval for this exact version and platform.", system: true },
        ...(blocked ? [{ rule: "turtwig-bounce-instagram", reason: turtwigRule.reason, system: true }] : [])],
      warnings: [], systemRuleHit: blocked ? "turtwig-bounce-instagram" : null });
  }
  return json(route, { error: "not found" }, 404);
}
