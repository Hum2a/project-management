import { describe, expect, it } from "vitest";
import { describeSession, displayName, initialsFor } from "./account-client";

describe("account profile helpers", () => {
  it("falls back to a friendly name and initials when the profile name is empty", () => {
    expect(displayName("  ", "humza.owner@example.test")).toBe("Humza Owner");
    expect(displayName("Ada Lovelace", "ada@example.test")).toBe("Ada Lovelace");
    expect(initialsFor("Ada Lovelace")).toBe("AL");
    expect(initialsFor("", "P")).toBe("P");
  });

  it("describes common browser sessions without exposing raw user-agent strings", () => {
    expect(describeSession("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36"))
      .toBe("Google Chrome on macOS");
    expect(describeSession("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1"))
      .toBe("Safari on iOS");
    expect(describeSession("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/133.0"))
      .toBe("Firefox on Windows");
    expect(describeSession(null)).toBe("Unknown browser");
  });
});
