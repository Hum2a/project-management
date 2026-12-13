import { describe, expect, it } from "vitest";
import { pullOffset, shouldRefresh } from "./pull";

describe("pull to refresh", () => {
  it("ignores pulls that start below the top", () => {
    expect(pullOffset(120, 8)).toBe(0);
  });

  it("caps the indicator and refreshes past the threshold", () => {
    expect(pullOffset(160, 0)).toBe(80);
    expect(shouldRefresh(80)).toBe(true);
    expect(shouldRefresh(40)).toBe(false);
    expect(pullOffset(400, 0)).toBe(96);
  });
});
