import { describe, expect, it } from "vitest";
import { compact, rangeFor, rate, readMetricForm } from "./content-analytics";

describe("analytics on the web (PRJ-1847)", () => {
  it("shortens big numbers and never shows a missing one as zero", () => {
    expect(compact(null)).toBe("—");
    expect(compact(950)).toBe("950");
    expect(compact(1234)).toBe("1.2K");
    expect(compact(25_000)).toBe("25K");
    expect(compact(2_500_000)).toBe("2.5M");
    expect(compact(3_000_000)).toBe("3M");
    expect(rate(9.5)).toBe("9.5%");
    expect(rate(null)).toBe("—");
  });
  it("reads the form and works out ranges", () => {
    expect(readMetricForm({ views: "4,200", likes: " 31 ", comments: "" })).toEqual({ views: 4200, likes: 31 });
    expect(readMetricForm({ views: "12.5" })).toBeNull();
    expect(rangeFor(30, new Date("2027-02-05T12:00:00Z"))).toEqual({ from: "2027-01-07", to: "2027-02-05" });
  });
});
