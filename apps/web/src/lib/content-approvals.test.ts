import { describe, expect, it } from "vitest";
import { STATUS_LABEL, rightsKindLabel, waitingLine } from "./content-approvals";

describe("approval helpers (PRJ-1840)", () => {
  it("labels in plain words", () => {
    expect(STATUS_LABEL.stale).toBe("Approved an older version");
    expect(rightsKindLabel("ip-decision")).toBe("IP decision (Humza)");
    expect(rightsKindLabel("custom")).toBe("custom");
  });
  it("says who still needs to decide", () => {
    expect(waitingLine([])).toContain("ready to schedule");
    expect(waitingLine(["blog"])).toBe("Needs a decision for blog");
    expect(waitingLine(["a", "b"])).toBe("Needs decisions for 2 platforms: a, b");
  });
});
