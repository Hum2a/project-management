import { describe, expect, it } from "vitest";
import { decideAgentAuth, githubPermissionAllowsWrite } from "../src/github-auth.ts";

describe("github permission", () => {
  it("allows write access and rejects read-only", () => {
    expect(githubPermissionAllowsWrite("admin")).toBe(true);
    expect(githubPermissionAllowsWrite("write")).toBe(true);
    expect(githubPermissionAllowsWrite("maintain")).toBe(true);
    expect(githubPermissionAllowsWrite("read")).toBe(false);
    expect(githubPermissionAllowsWrite("triage")).toBe(false);
    expect(githubPermissionAllowsWrite("none")).toBe(false);
    expect(githubPermissionAllowsWrite(null)).toBe(false);
  });
});

describe("decideAgentAuth", () => {
  it("keeps board tokens scoped to their agent", () => {
    expect(decideAgentAuth({ boardTokenAgent: "grok", githubLogin: null, githubPermission: null, agentHeader: null }))
      .toEqual({ ok: true, value: { agent: "grok", via: "board-token", login: null } });
    expect(decideAgentAuth({ boardTokenAgent: "grok", githubLogin: null, githubPermission: null, agentHeader: "mudkip" }))
      .toEqual({ ok: true, value: { agent: "grok", via: "board-token", login: null } });
    expect(decideAgentAuth({ boardTokenAgent: "grok", githubLogin: null, githubPermission: null, agentHeader: "muse" }))
      .toMatchObject({ ok: false, status: 403 });
    expect(decideAgentAuth({ boardTokenAgent: "grok", githubLogin: null, githubPermission: null, agentHeader: "not-a-bot" }))
      .toMatchObject({ ok: false, status: 400 });
  });

  it("accepts a github writer stating a known agent", () => {
    expect(decideAgentAuth({ boardTokenAgent: null, githubLogin: "Hum2a", githubPermission: "admin", agentHeader: "muse" }))
      .toEqual({ ok: true, value: { agent: "muse", via: "github", login: "Hum2a" } });
    expect(decideAgentAuth({ boardTokenAgent: null, githubLogin: "someone", githubPermission: "write", agentHeader: "turtwig" }))
      .toEqual({ ok: true, value: { agent: "muse", via: "github", login: "someone" } });
  });

  it("rejects read-only users, bad tokens, and unknown agents", () => {
    expect(decideAgentAuth({ boardTokenAgent: null, githubLogin: "reader", githubPermission: "read", agentHeader: "muse" }))
      .toMatchObject({ ok: false, status: 403 });
    expect(decideAgentAuth({ boardTokenAgent: null, githubLogin: null, githubPermission: null, agentHeader: "muse" }))
      .toMatchObject({ ok: false, status: 401 });
    expect(decideAgentAuth({ boardTokenAgent: null, githubLogin: "Hum2a", githubPermission: "admin", agentHeader: "not-a-bot" }))
      .toMatchObject({ ok: false, status: 400, error: "unknown agent" });
    expect(decideAgentAuth({ boardTokenAgent: null, githubLogin: "Hum2a", githubPermission: "admin", agentHeader: null }))
      .toMatchObject({ ok: false, status: 400 });
  });
});
