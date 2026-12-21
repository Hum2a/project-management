import { describe, expect, it } from "vitest";
import { buildReferencePack, characterFlags, normaliseHex, parseCharacterDraft, parseReferences, referencePackText } from "../src/index.ts";

describe("character sheets (PRJ-1838)", () => {
  it("parses a sheet: name required on create, palette hex normalised, unknown fields refused", () => {
    expect(parseCharacterDraft({}, "create")).toEqual({ ok: false, error: "name is required" });
    expect(parseCharacterDraft({}, "edit")).toEqual({ ok: true, value: {} });
    expect(parseCharacterDraft({ name: "x", colour: "red" }, "create")).toMatchObject({ ok: false, error: expect.stringContaining("colour") });
    const parsed = parseCharacterDraft({ name: "  Water   hero ", aliases: ["Water hero", "Aqua"], palette: [{ name: "Sea", hex: "1AB" }, { hex: "#00FF88" }], owner: "Turtwig" }, "create");
    expect(parsed).toMatchObject({ ok: true, value: { name: "Water hero", aliases: ["Aqua"], palette: [{ name: "Sea", hex: "#11aabb" }, { name: "#00ff88", hex: "#00ff88" }], owner: "muse" } });
    expect(parseCharacterDraft({ name: "x", palette: [{ hex: "blue" }] }, "create")).toMatchObject({ ok: false });
    expect(parseCharacterDraft({ name: "x", rightsOrigin: "fan-inspired", ipRisk: "none" }, "create")).toMatchObject({ ok: false, error: expect.stringContaining("fan-inspired") });
    expect(parseCharacterDraft({ relationships: [{ character: "Shadow beast", kind: "rival" }] }, "edit")).toMatchObject({ ok: true, value: { relationships: [{ character: "Shadow beast", kind: "rival", note: null }] } });
    expect(parseCharacterDraft({ relationships: [{ character: "x", kind: "frenemy" }] }, "edit")).toMatchObject({ ok: false });
    expect(normaliseHex("#ABC")).toBe("#aabbcc");
    expect(normaliseHex("#abcd")).toBeNull();
  });

  it("parses references: labels for expressions, one primary, one image per turnaround view", () => {
    expect(parseReferences({ references: [{ assetId: "asset-3", slot: "turnaround-front", primary: true }, { assetId: "ASSET-4", slot: "expression", label: "angry" }] }))
      .toEqual({ ok: true, value: [{ assetId: "ASSET-3", slot: "turnaround-front", label: null, primary: true }, { assetId: "ASSET-4", slot: "expression", label: "angry", primary: false }] });
    expect(parseReferences({ references: [{ assetId: "ASSET-4", slot: "expression" }] })).toMatchObject({ ok: false, error: expect.stringContaining("label") });
    expect(parseReferences({ references: [{ assetId: "ASSET-1", primary: true }, { assetId: "ASSET-2", primary: true }] })).toMatchObject({ ok: false });
    expect(parseReferences({ references: [{ assetId: "ASSET-1", slot: "turnaround-side" }, { assetId: "ASSET-2", slot: "turnaround-side" }] })).toMatchObject({ ok: false });
    expect(parseReferences({ references: [{ assetId: "CNT-1" }] })).toMatchObject({ ok: false });
  });

  it("flags fan-inspired sheets and incomplete turnarounds", () => {
    const base = { rightsOrigin: "original", rightsStatus: "cleared", ipRisk: "none", franchises: [] as string[] };
    expect(characterFlags(base, [])).toEqual(["No reference images yet"]);
    expect(characterFlags(base, [{ slot: "turnaround-front" }])).toEqual(["Turnaround missing: three-quarter, side, back"]);
    expect(characterFlags({ ...base, rightsOrigin: "fan-inspired", franchises: ["Pokémon"] }, [{ slot: "other" }])[0]).toMatch(/Pokémon: needs a human rights decision/);
  });

  it("builds a pack from current references only and says why others were skipped", () => {
    const character = { id: "CHAR-1", name: "Water hero", aliases: [], series: "Anime duels", description: "Blue coat", personality: "Calm", voice: null,
      palette: [{ name: "Sea", hex: "#11aabb" }], relationships: [], flags: [] };
    const asset = (id: string, over = {}) => ({ id, title: id, kind: "image", isCurrent: true, archivedAt: null, fileUrl: `/api/content/library/${id}/file`, url: null, contentType: "image/png", qaFlags: [], ipFlags: [], ...over });
    const pack = buildReferencePack(character, [
      { assetId: "ASSET-1", slot: "turnaround-front", label: null, primary: true, asset: asset("ASSET-1") },
      { assetId: "ASSET-2", slot: "expression", label: "angry", primary: false, asset: asset("ASSET-2", { isCurrent: false }) },
      { assetId: "ASSET-3", slot: "pose", label: "jump", primary: false, asset: asset("ASSET-3", { archivedAt: "2026-12-21" }) },
      { assetId: "ASSET-9", slot: "other", label: null, primary: false, asset: null },
    ], "https://projects.humza.website");
    expect(pack.references.map((r) => r.assetId)).toEqual(["ASSET-1"]);
    expect(pack.references[0]!.file).toBe("https://projects.humza.website/api/content/library/ASSET-1/file");
    expect(pack.skipped.map((s) => s.reason)).toEqual([expect.stringContaining("not the current version"), "archived", "asset no longer exists"]);
    expect(pack.ready).toBe(false);
    const text = referencePackText(pack);
    expect(text).toContain("Character: Water hero · Anime duels");
    expect(text).toContain("Palette: Sea #11aabb");
    expect(text).toContain("- Front [primary]: ASSET-1 https://projects.humza.website/api/content/library/ASSET-1/file");
    const clean = buildReferencePack(character, [{ assetId: "ASSET-1", slot: "other", label: null, primary: false, asset: asset("ASSET-1") }]);
    expect(clean.ready).toBe(true);
    expect(clean.references[0]!.file).toBe("/api/content/library/ASSET-1/file");
  });
});
