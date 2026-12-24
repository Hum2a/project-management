import { describe, expect, it } from "vitest";
import { agentWriteHeaders, parseWhoami, writeAuthError, writeIdentityForSession } from "./agent-auth";

describe("parseWhoami", () => {
  it("accepts a board-token identity", () => {
    expect(parseWhoami({ authenticated: true, agent: "muse", login: null, via: "board-token" })).toEqual({
      agent: "muse",
      login: null,
      via: "board-token",
      admin: false,
    });
  });
  it("accepts a GitHub identity and admin", () => {
    expect(parseWhoami({ authenticated: true, agent: "humza", login: "Hum2a", via: "github" })?.login).toBe("Hum2a");
    expect(parseWhoami({ authenticated: true, admin: true, agent: null })?.admin).toBe(true);
  });
  it("rejects anonymous or malformed bodies", () => {
    expect(parseWhoami({ authenticated: false, agent: null })).toBeNull();
    expect(parseWhoami({ authenticated: true })).toBeNull();
    expect(parseWhoami(null)).toBeNull();
    expect(parseWhoami("muse")).toBeNull();
  });
});

describe("write auth helpers", () => {
  it("builds headers without leaking empty values", () => {
    expect(agentWriteHeaders("tok", "muse")).toEqual({
      "content-type": "application/json",
      authorization: "Bearer tok",
      "x-agent": "muse",
    });
    expect(agentWriteHeaders("", "")).toEqual({ "content-type": "application/json" });
  });
  it("explains 401s in plain English", () => {
    expect(writeAuthError(401)).toContain("Sign in again");
    expect(writeAuthError(403)).toContain("account permissions");
    expect(writeAuthError(500, "Boom")).toBe("Boom");
  });
  it("maps a signed-in session to the human seat without a token", () => {
    expect(writeIdentityForSession({
      user: { email: "member@example.test" },
      account: { role: "member" },
    })).toEqual({
      agent: "humza",
      login: "member@example.test",
      via: "session",
      admin: false,
    });
  });
});
