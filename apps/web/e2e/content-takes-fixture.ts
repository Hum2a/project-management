import type { Route } from "@playwright/test";
import { compareTakes } from "@pm/core";
import type { LibraryState } from "./content-library-fixture";

/**
 * Canned takes compare and finished-work API (PRJ-1839) for e2e, over the
 * library fixture's assets. Stateful per page.
 */
const now = "2026-12-21T12:00:00.000Z";
type Review = { verdict: string | null; note: string | null; reviewedBy: string; reviewedAt: string };
type Choice = { assetId: string; reason: string; chosenBy: string; chosenAt: string };
export interface TakesState { reviews: Record<string, Review>; choices: Record<string, Choice>; events: Record<string, unknown>[] }

export function newTakesState(): TakesState {
  return { reviews: { "ASSET-2": { verdict: "reject", note: "Laggy on the turn", reviewedBy: "humza", reviewedAt: now } }, choices: {}, events: [] };
}

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

export function fulfillTakes(route: Route, path: string, state: TakesState, library: LibraryState): Promise<void> | null {
  const method = route.request().method();
  const body = () => JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
  const find = (ref: string) => library.assets.find((a) => a.id === ref.toUpperCase()) ?? (ref === ":id" ? library.assets[0] : undefined);
  const takes = (familyId: string) => {
    const family = library.assets.filter((a) => a.familyId === familyId);
    const choice = state.choices[familyId] ?? null;
    return {
      familyId, choice,
      takes: family.map((a) => ({ asset: a, review: state.reviews[a.id] ?? null, chosen: choice?.assetId === a.id })),
      compare: compareTakes(family.filter((a) => !a.archivedAt) as never),
    };
  };

  const t = path.match(/^\/api\/content\/library\/([^/]+)\/(takes|review|choose)$/);
  if (t) {
    const asset = find(decodeURIComponent(t[1]!));
    if (!asset) return json(route, { error: "not found" }, 404);
    if (t[2] === "takes" && method === "GET") return json(route, takes(asset.familyId));
    if (t[2] === "review" && method === "POST") {
      const b = body();
      if ("verdict" in b && b.verdict !== null && !["keep", "maybe", "reject"].includes(String(b.verdict))) return json(route, { error: "verdict must be keep, maybe, reject or null" }, 400);
      const prior = state.reviews[asset.id];
      state.reviews[asset.id] = { verdict: "verdict" in b ? (b.verdict as string | null) : prior?.verdict ?? null, note: "note" in b ? String(b.note ?? "").trim() || null : prior?.note ?? null, reviewedBy: "claude", reviewedAt: now };
      state.events.unshift({ id: `t${state.events.length + 1}`, assetId: asset.id, actor: "claude", via: "ui", action: "take_reviewed", note: state.reviews[asset.id]!.note, at: now });
      return json(route, takes(asset.familyId));
    }
    if (t[2] === "choose" && method === "POST") {
      const b = body();
      const reason = String(b.reason ?? "").trim();
      if (reason.length < 3) return json(route, { error: "say why this take wins, so the archive keeps the story" }, 400);
      for (const a of library.assets.filter((x) => x.familyId === asset.familyId)) {
        a.isCurrent = a.id === asset.id;
        if (b.final === true) a.isFinal = a.id === asset.id;
      }
      state.choices[asset.familyId] = { assetId: asset.id, reason, chosenBy: "claude", chosenAt: now };
      state.reviews[asset.id] = { ...(state.reviews[asset.id] ?? { note: null }), verdict: "keep", reviewedBy: "claude", reviewedAt: now };
      state.events.unshift({ id: `t${state.events.length + 1}`, assetId: asset.id, actor: "claude", via: "ui", action: "take_chosen", note: reason, at: now });
      return json(route, takes(asset.familyId));
    }
    return json(route, { error: "not found" }, 404);
  }

  if (path === "/api/content/archive" && method === "GET") {
    const p = new URL(route.request().url()).searchParams;
    const finals = library.assets.filter((a) => a.isFinal && !a.archivedAt)
      .filter((a) => !p.get("character") || (a.characters as string[]).includes(p.get("character")!))
      .filter((a) => !p.get("q") || a.title.toLowerCase().includes(p.get("q")!.toLowerCase()));
    const characters = [...new Set(library.assets.filter((a) => a.isFinal && !a.archivedAt).flatMap((a) => a.characters as string[]))];
    return json(route, {
      entries: finals.map((a) => ({ asset: a, takesTried: library.assets.filter((x) => x.familyId === a.familyId).length, chosenReason: state.choices[a.familyId]?.reason ?? null,
        item: a.itemId ? { id: String(a.itemId), title: "Moonlit ruins duel", type: "animation", stage: "production" } : null })),
      total: finals.length, limit: 60, offset: 0,
      facets: { years: finals.length ? [{ year: 2026, count: finals.length }] : [], series: [], characters: characters.map((name) => ({ name, count: 1 })) },
    });
  }
  const e = path.match(/^\/api\/content\/archive\/([^/]+)$/);
  if (e && method === "GET") {
    const asset = find(decodeURIComponent(e[1]!));
    if (!asset || (e[1] !== ":id" && (!asset.isFinal || asset.archivedAt))) return json(route, { error: `${e[1]} is not in the archive: mark a take final first` }, 404);
    const data = takes(asset.familyId);
    return json(route, {
      asset, ...data,
      item: asset.itemId ? { id: String(asset.itemId), title: "Moonlit ruins duel", type: "animation", stage: "production" } : null,
      characters: (asset.characters as string[]).includes("Water hero") ? [{ id: "CHAR-1", name: "Water hero" }] : [],
      story: data.takes.map((x) => `${x.asset.id} ${x.asset.title}: ${x.chosen ? "chosen" : x.review?.verdict ?? "not reviewed"}${x.review?.note ? ` (${x.review.note})` : ""}`),
      events: state.events.filter((ev) => data.takes.some((x) => x.asset.id === ev.assetId)),
    });
  }
  return null;
}
