import { describe, expect, it } from "vitest";
import { compareTakes, parseArchiveQuery, parseTakeChoice, parseTakeReview, takeStory } from "../src/index.ts";

describe("take reviews and choices (PRJ-1839)", () => {
  it("parses reviews", () => {
    expect(parseTakeReview({ verdict: "keep", note: "  smooth  " })).toEqual({ ok: true, value: { verdict: "keep", note: "smooth" } });
    expect(parseTakeReview({ verdict: null })).toEqual({ ok: true, value: { verdict: null, note: null } });
    expect(parseTakeReview({ verdict: "great" }).ok).toBe(false);
    expect(parseTakeReview({}).ok).toBe(false);
    expect(parseTakeReview({ verdict: "keep", extra: 1 }).ok).toBe(false);
    expect(parseTakeReview({ note: "x".repeat(2001) }).ok).toBe(false);
  });
  it("needs a reason to choose", () => {
    expect(parseTakeChoice({ reason: "ok" }).ok).toBe(false);
    expect(parseTakeChoice({ reason: "Smoothest motion", final: true })).toEqual({ ok: true, value: { reason: "Smoothest motion", final: true } });
    expect(parseTakeChoice({ reason: "Smoothest motion", final: "yes" }).ok).toBe(false);
  });
});

describe("compare and archive", () => {
  it("marks the facts that differ", () => {
    const base = { kind: "video", sizeBytes: 2 * 1024 * 1024, provider: "kling", model: "2.1", costPence: 40, qaFlags: [] };
    const rows = compareTakes([
      { ...base, id: "ASSET-1", media: { durationSeconds: 5, width: 1080, height: 1920, fpsClaimed: 60 } },
      { ...base, id: "ASSET-2", media: { durationSeconds: 5, width: 1080, height: 1920, fpsMeasured: 30 } },
    ]);
    const by = Object.fromEntries(rows.map((r) => [r.label, r]));
    expect(by.Length).toMatchObject({ values: ["5s", "5s"], differs: false });
    expect(by["Frame rate"]).toMatchObject({ values: ["60 fps (claimed, not checked)", "30 fps (measured)"], differs: true });
    expect(by.Cost!.values).toEqual(["£0.40", "£0.40"]);
  });
  it("parses archive filters", () => {
    expect(parseArchiveQuery((k) => ({ year: "2026", series: " Duels " })[k])).toMatchObject({ year: 2026, series: "Duels", limit: 60 });
    expect(parseArchiveQuery((k) => ({ year: "26" })[k])).toEqual({ error: "year must be four digits, like 2026" });
    expect(parseArchiveQuery((k) => ({ limit: "500" })[k])).toHaveProperty("error");
  });
  it("tells the story of the takes", () => {
    expect(takeStory([
      { id: "ASSET-1", title: "Take 1", verdict: "reject", note: "laggy", chosen: false },
      { id: "ASSET-2", title: "Take 2", verdict: "keep", note: null, chosen: true },
      { id: "ASSET-3", title: "Take 3", verdict: null, note: null, chosen: false },
    ])).toEqual(["ASSET-1 Take 1: reject (laggy)", "ASSET-2 Take 2: chosen", "ASSET-3 Take 3: not reviewed"]);
  });
});
