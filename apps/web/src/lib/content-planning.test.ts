import { describe, expect, it } from "vitest";
import { byDay, cadenceLine, monthRange, thisMonth } from "./content-planning";

describe("planning helpers (PRJ-1842)", () => {
  it("works out a month and its neighbours", () => {
    expect(monthRange("2027-02")).toMatchObject({ from: "2027-02-01", to: "2027-02-28", prev: "2027-01", next: "2027-03", label: "February 2027" });
    expect(monthRange("2027-12").next).toBe("2028-01");
    expect(thisMonth(new Date("2027-05-09T10:00:00Z"))).toBe("2027-05");
  });
  it("groups entries by day in order", () => {
    const e = (date: string, title: string) => ({ date, at: null, kind: "due" as const, itemId: null, title, platformAccount: null, stage: null, series: null, url: null });
    const days = byDay([e("2027-02-03", "b"), e("2027-02-01", "a"), e("2027-02-03", "c")]);
    expect(days.map((d) => [d.date, d.entries.length])).toEqual([["2027-02-01", 1], ["2027-02-03", 2]]);
    expect(days[0]?.label).toBe("Mon 1 Feb");
  });
  it("describes a series cadence in plain words", () => {
    expect(cadenceLine({ cadenceDays: 7, nextDueOn: "2027-02-08", overdue: false, daysLate: 0 })).toBe("Every week · next due 8 Feb");
    expect(cadenceLine({ cadenceDays: 3, nextDueOn: "2027-02-01", overdue: true, daysLate: 2 })).toBe("Every 3 days · 2 days late");
    expect(cadenceLine({ cadenceDays: null, nextDueOn: null, overdue: false, daysLate: 0 })).toBe("No regular schedule");
  });
});
