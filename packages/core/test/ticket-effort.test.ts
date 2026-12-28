import { describe, expect, it } from "vitest";
import {
  formatEffortHours,
  formatEffortSummary,
  parseEffortHoursValue,
  parseTicketBulk,
  parseTicketComplexity,
  parseTicketCreate,
  parseTicketDifficulty,
  parseTicketImport,
  parseTicketListQuery,
  parseTicketPatch,
  parseTicketTShirtSize,
  parseTicketUncertainty,
} from "../src/index.ts";

describe("ticket effort helpers", () => {
  it("normalizes difficulty, complexity, size, and uncertainty", () => {
    expect(parseTicketDifficulty("Very-Hard")).toBe("very_hard");
    expect(parseTicketDifficulty("trivial")).toBe("trivial");
    expect(parseTicketDifficulty("impossible")).toBeNull();

    expect(parseTicketComplexity("very high")).toBe("very_high");
    expect(parseTicketComplexity("moderate")).toBe("moderate");
    expect(parseTicketComplexity("extreme")).toBeNull();

    expect(parseTicketTShirtSize("XL")).toBe("xl");
    expect(parseTicketTShirtSize("xxl")).toBe("xxl");
    expect(parseTicketTShirtSize("3xl")).toBeNull();

    expect(parseTicketUncertainty("High")).toBe("high");
    expect(parseTicketUncertainty("none")).toBeNull();
  });

  it("parses effort hours within range and rejects invalid values", () => {
    expect(parseEffortHoursValue(null, "estimatedHours")).toEqual({ ok: true, value: null });
    expect(parseEffortHoursValue("", "estimatedHours")).toEqual({ ok: true, value: null });
    expect(parseEffortHoursValue("2.5", "estimatedHours")).toEqual({ ok: true, value: 2.5 });
    expect(parseEffortHoursValue(0.333, "actualHours")).toEqual({ ok: true, value: 0.33 });
    expect(parseEffortHoursValue(0, "actualHours")).toEqual({ ok: true, value: 0 });
    expect(parseEffortHoursValue(10_000, "estimatedHours")).toEqual({ ok: true, value: 10_000 });
    expect(parseEffortHoursValue(-1, "estimatedHours").ok).toBe(false);
    expect(parseEffortHoursValue(10_001, "estimatedHours").ok).toBe(false);
    expect(parseEffortHoursValue("abc", "estimatedHours").ok).toBe(false);
  });

  it("formats effort hours and summaries cleanly", () => {
    expect(formatEffortHours(0.5)).toBe("30m");
    expect(formatEffortHours(1.5)).toBe("1.5h");
    expect(formatEffortHours(8)).toBe("8h");
    expect(formatEffortHours(0)).toBe("0h");
    expect(formatEffortHours(null)).toBe("");

    expect(formatEffortSummary({
      tShirtSize: "m",
      difficulty: "hard",
      estimatedHours: 4,
      complexity: "high",
    })).toBe("M · Hard · 4h · High complexity");
    expect(formatEffortSummary({})).toBe("");
  });
});

describe("ticket parsers with effort fields", () => {
  it("accepts and defaults effort fields on create", () => {
    const minimal = parseTicketCreate({ type: "task", title: "Simple" }, "humza");
    expect(minimal.ok).toBe(true);
    if (minimal.ok) {
      expect(minimal.value.difficulty).toBeNull();
      expect(minimal.value.estimatedHours).toBeNull();
      expect(minimal.value.actualHours).toBeNull();
      expect(minimal.value.complexity).toBeNull();
      expect(minimal.value.tShirtSize).toBeNull();
      expect(minimal.value.uncertainty).toBeNull();
      expect(minimal.value.effortNotes).toBeNull();
    }

    const full = parseTicketCreate({
      type: "feature",
      title: "Complex flow",
      difficulty: "Very Hard",
      estimated_hours: 12.5,
      actualHours: "14",
      complexity: "high",
      size: "l",
      uncertainty: "medium",
      effortNotes: "  Depends on migration review  ",
    }, "humza");
    expect(full.ok).toBe(true);
    if (full.ok) {
      expect(full.value.difficulty).toBe("very_hard");
      expect(full.value.estimatedHours).toBe(12.5);
      expect(full.value.actualHours).toBe(14);
      expect(full.value.complexity).toBe("high");
      expect(full.value.tShirtSize).toBe("l");
      expect(full.value.uncertainty).toBe("medium");
      expect(full.value.effortNotes).toBe("Depends on migration review");
    }
  });

  it("validates and clears effort fields on patch", () => {
    const patched = parseTicketPatch({
      difficulty: "medium",
      estimatedHours: 3.5,
      actualHours: null,
      tShirtSize: "s",
      complexity: "low",
      uncertainty: "low",
      effortNotes: "",
    }, "humza");
    expect(patched.ok).toBe(true);
    if (patched.ok) {
      expect(patched.value.difficulty).toBe("medium");
      expect(patched.value.estimatedHours).toBe(3.5);
      expect(patched.value.actualHours).toBeNull();
      expect(patched.value.tShirtSize).toBe("s");
      expect(patched.value.effortNotes).toBeNull();
    }

    expect(parseTicketPatch({ difficulty: "nope" }, "humza").ok).toBe(false);
    expect(parseTicketPatch({ effortNotes: "x".repeat(501) }, "humza").ok).toBe(false);
  });

  it("supports effort filters and sorts in list query, bulk, and import defaults", () => {
    const list = parseTicketListQuery({
      difficulty: "hard",
      tShirtSize: "l",
      complexity: "high",
      uncertainty: "low",
      sort: "estimatedHours",
      order: "desc",
    });
    expect(list.ok).toBe(true);
    if (list.ok) {
      expect(list.value.difficulty).toBe("hard");
      expect(list.value.tShirtSize).toBe("l");
      expect(list.value.complexity).toBe("high");
      expect(list.value.uncertainty).toBe("low");
      expect(list.value.sort).toBe("estimatedHours");
      expect(list.value.order).toBe("desc");
    }

    const bulk = parseTicketBulk({
      keys: ["PRJ-1"],
      patch: { difficulty: "easy", tShirtSize: "s", estimatedHours: 2 },
    }, "humza");
    expect(bulk.ok).toBe(true);

    const imp = parseTicketImport({
      defaults: { difficulty: "medium", tShirtSize: "m", uncertainty: "low" },
      tickets: [{ type: "task", title: "Imported task" }],
    }, "humza");
    expect(imp.ok).toBe(true);
    if (imp.ok && "difficulty" in imp.value.drafts[0]!) {
      expect(imp.value.drafts[0].difficulty).toBe("medium");
      expect(imp.value.drafts[0].tShirtSize).toBe("m");
      expect(imp.value.drafts[0].uncertainty).toBe("low");
    }
  });
});
