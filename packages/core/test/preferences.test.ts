import { describe, expect, it } from "vitest";
import { PREFERENCE_KEYS, parsePreferencesPatch, preferencesFromRows, toggleFavourite } from "../src/preferences.ts";

describe("parsePreferencesPatch", () => {
  it("accepts every known key with a valid value", () => {
    const parsed = parsePreferencesPatch({
      projectFavourites: ["p1", " p2 ", "p1"],
      issueColumns: ["identifier", "title"],
      overviewLayout: { order: ["weekly-chart", "orphans"], visible: { orphans: false } },
      density: "compact",
      accent: "teal",
      pageEffects: false,
      colorblindCharts: true,
      overseerNav: false,
      commandRecent: [{ label: "Issues", path: "/issues", group: "Views" }],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(Object.keys(parsed.value).sort()).toEqual([...PREFERENCE_KEYS].sort());
    expect(parsed.value.projectFavourites).toEqual(["p1", "p2"]);
  });

  it("treats null as a reset", () => {
    expect(parsePreferencesPatch({ density: null })).toEqual({ ok: true, value: { density: null } });
  });

  it.each([
    [{ nope: true }, "unknown preference"],
    [{}, "nothing to update"],
    [{ density: "huge" }, "density must be one of"],
    [{ pageEffects: "yes" }, "pageEffects must be true or false"],
    [{ issueColumns: [] }, "at least one column"],
    [{ issueColumns: ["bogus"] }, "is not one of"],
    [{ overviewLayout: { order: ["bogus"], visible: {} } }, "is not one of"],
    [{ overviewLayout: { order: [], visible: { orphans: "x" } } }, "must be true or false"],
    [{ commandRecent: [{ label: "x", path: "http://evil", group: "g" }] }, "must start with /"],
    [{ projectFavourites: "p1" }, "must be an array"],
  ])("rejects %j", (body, message) => {
    const parsed = parsePreferencesPatch(body as Record<string, unknown>);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain(message);
  });
});

describe("preferencesFromRows", () => {
  it("keeps valid rows and drops stale or unknown ones", () => {
    expect(
      preferencesFromRows([
        { key: "accent", value: "rose" },
        { key: "accent-old", value: "x" },
        { key: "density", value: "giant" },
      ]),
    ).toEqual({ accent: "rose" });
  });
});

describe("toggleFavourite", () => {
  it("adds once and removes", () => {
    expect(toggleFavourite(["a"], "b", true)).toEqual(["a", "b"]);
    expect(toggleFavourite(["a", "b"], "b", true)).toEqual(["a", "b"]);
    expect(toggleFavourite(["a", "b"], "a", false)).toEqual(["b"]);
    expect(toggleFavourite(undefined, "a", false)).toEqual([]);
  });
});
