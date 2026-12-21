import { describe, expect, it } from "vitest";
import { archiveQuery, defaultShown, verdictLabel, type Take } from "./content-takes";

const take = (id: string, verdict: Take["review"] extends infer R ? (R extends { verdict: infer V } ? V : never) : never = null, archived = false) =>
  ({ asset: { id, archivedAt: archived ? "2026-12-21" : null }, review: verdict ? { verdict, note: null, reviewedBy: "x", reviewedAt: null } : null, chosen: false }) as unknown as Take;

describe("takes helpers", () => {
  it("shows live, non-rejected takes first", () => {
    expect(defaultShown([take("A", "reject"), take("B"), take("C", "keep"), take("D", null, true)])).toEqual(["B", "C"]);
    // Fewer than two good takes: show every live one.
    expect(defaultShown([take("A", "reject"), take("B")])).toEqual(["A", "B"]);
    expect(defaultShown(["A", "B", "C", "D", "E"].map((id) => take(id)), 4)).toEqual(["B", "C", "D", "E"]);
  });
  it("labels verdicts and keeps archive filters", () => {
    expect(verdictLabel("maybe")).toBe("Maybe");
    expect(verdictLabel(null)).toBe("Not reviewed");
    expect(archiveQuery(new URLSearchParams("year=2026&view=grid&character=Water+hero"))).toBe("year=2026&character=Water+hero");
  });
});
