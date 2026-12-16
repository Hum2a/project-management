import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-cache";
import { bellErrorMessage, hasRecommendedOff, type BellRule } from "@/lib/notification-bell";

const rule = (over: Partial<BellRule>): BellRule => ({
  id: "blocked_work",
  label: "Blocked issues",
  description: "Issues marked blocked.",
  enabled: false,
  recommended: true,
  ...over,
});

describe("notification bell helpers (PRJ-617)", () => {
  it("offers Enable recommended only while a recommended rule is off", () => {
    expect(hasRecommendedOff([rule({})])).toBe(true);
    expect(hasRecommendedOff([rule({ enabled: true })])).toBe(false);
    expect(hasRecommendedOff([rule({ recommended: false })])).toBe(false);
    expect(hasRecommendedOff([])).toBe(false);
  });

  it("turns a 401 into sign-in guidance, not an ADMIN_TOKEN dead end", () => {
    const message = bellErrorMessage(new ApiError(401, "unauthorized"), "change that rule");
    expect(message).toContain("identity chip");
    expect(message).toContain("no admin token needed");
  });

  it("explains rate limits and other failures visibly", () => {
    expect(bellErrorMessage(new ApiError(429, "rate limited"), "enable the recommended rules")).toContain(
      "Wait a minute",
    );
    expect(bellErrorMessage(new ApiError(500, "boom"), "mark that read")).toContain("boom");
    expect(bellErrorMessage(new Error("offline"), "load notifications")).toContain("offline");
  });
});
