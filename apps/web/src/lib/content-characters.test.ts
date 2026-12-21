import { describe, expect, it } from "vitest";
import { characterEditBody, move, referencesBody, type ContentCharacter } from "./content-characters";

const base: ContentCharacter = {
  id: "CHAR-1", number: 1, name: "Water hero", aliases: ["Aqua"], series: null, description: null, personality: null, voice: null, palette: [{ name: "Sea", hex: "#11aabb" }],
  relationships: [], rightsOrigin: "original", rightsStatus: "unknown", ipRisk: "unknown", franchises: [], owner: null, notes: null, version: 3, createdBy: "humza",
  createdAt: null, updatedAt: null, archivedAt: null,
};
const form = (fields: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };

describe("character sheet helpers", () => {
  it("sends only changed fields with expectedVersion", () => {
    expect(characterEditBody(base, form({ name: "Water hero", aliases: "Aqua" }), base.palette, [])).toBeNull();
    expect(characterEditBody(base, form({ name: "Tide hero", aliases: "Aqua, Tide", personality: "Calm" }), base.palette, [])).toEqual({
      name: "Tide hero", aliases: ["Aqua", "Tide"], personality: "Calm", expectedVersion: 3,
    });
    expect(characterEditBody(base, form({}), [{ name: "", hex: "#FF0000" }], [{ character: " Rival ", kind: "rival", note: " " }])).toEqual({
      palette: [{ name: "#FF0000", hex: "#ff0000" }], relationships: [{ character: "Rival", kind: "rival", note: null }], expectedVersion: 3,
    });
  });
  it("checks references before sending", () => {
    const ref = (slot: string, label = "", primary = false) => ({ assetId: "ASSET-1", slot, label, primary, title: "x" });
    expect(referencesBody([ref("pose")]).error).toMatch(/label/);
    expect(referencesBody([ref("turnaround-front"), ref("turnaround-front")]).error).toMatch(/one image/);
    expect(referencesBody([ref("other", "", true), ref("other", "", true)]).error).toMatch(/main one/);
    expect(referencesBody([ref("pose", " running ", true)]).body).toEqual({ references: [{ assetId: "ASSET-1", slot: "pose", label: "running", primary: true }] });
  });
  it("moves within bounds", () => {
    expect(move([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
  });
});
