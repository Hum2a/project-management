import { describe, expect, it } from "vitest";
import {
  canManageProjectRestrictions,
  isAgentAllowedForProject,
  normalizeProjectRestrictionSlug,
  parseProjectRestrictionBody,
} from "../src/project-restrictions.ts";

describe("parseProjectRestrictionBody (PRJ-598)", () => {
  it("normalizes, resolves aliases, and deduplicates valid agent keys", () => {
    const result = parseProjectRestrictionBody({
      allowedAgents: ["Muse", "turtwig", "  GROK ", "mudkip", "claude", "claude"],
    });
    expect(result).toEqual({
      ok: true,
      value: { allowedAgents: ["muse", "grok", "claude"] },
    });
  });

  it("accepts an empty array to clear restrictions", () => {
    expect(parseProjectRestrictionBody({ allowedAgents: [] })).toEqual({
      ok: true,
      value: { allowedAgents: [] },
    });
  });

  it("rejects non-object bodies, missing/non-array allowedAgents, and unknown or empty keys", () => {
    expect(parseProjectRestrictionBody(null)).toMatchObject({ ok: false, status: 400 });
    expect(parseProjectRestrictionBody([])).toMatchObject({ ok: false, status: 400 });
    expect(parseProjectRestrictionBody({})).toMatchObject({ ok: false, status: 400 });
    expect(parseProjectRestrictionBody({ allowedAgents: "muse" })).toMatchObject({ ok: false, status: 400 });
    expect(parseProjectRestrictionBody({ allowedAgents: [""] })).toMatchObject({ ok: false, status: 400 });
    expect(parseProjectRestrictionBody({ allowedAgents: [123] })).toMatchObject({ ok: false, status: 400 });
    expect(parseProjectRestrictionBody({ allowedAgents: ["muse", "not-a-real-agent"] })).toEqual({
      ok: false,
      status: 400,
      error: "unknown agent key: not-a-real-agent",
    });
  });

  it("rejects overly large allowedAgents lists", () => {
    const tooMany = Array.from({ length: 51 }, () => "muse");
    expect(parseProjectRestrictionBody({ allowedAgents: tooMany })).toMatchObject({ ok: false, status: 400 });
  });
});

describe("isAgentAllowedForProject (PRJ-598)", () => {
  it("allows every agent when no restriction or an empty list is set", () => {
    expect(isAgentAllowedForProject(null, "claude")).toBe(true);
    expect(isAgentAllowedForProject(undefined, "dot")).toBe(true);
    expect(isAgentAllowedForProject([], "gemini")).toBe(true);
  });

  it("always allows humza regardless of allowedAgents", () => {
    expect(isAgentAllowedForProject(["muse"], "humza")).toBe(true);
    expect(isAgentAllowedForProject(["grok"], "HUMZA")).toBe(true);
  });

  it("allows listed agents (including aliases and case differences) and denies others", () => {
    expect(isAgentAllowedForProject(["muse", "grok"], "muse")).toBe(true);
    expect(isAgentAllowedForProject(["muse", "grok"], "turtwig")).toBe(true);
    expect(isAgentAllowedForProject(["muse", "grok"], "MUDKIP")).toBe(true);
    expect(isAgentAllowedForProject(["muse", "grok"], "claude")).toBe(false);
    expect(isAgentAllowedForProject(["muse", "grok"], "dot")).toBe(false);
    expect(isAgentAllowedForProject(["muse"], "")).toBe(false);
  });
});

describe("canManageProjectRestrictions and normalizeProjectRestrictionSlug", () => {
  it("restricts management to humza, muse (turtwig), and grok (mudkip)", () => {
    expect(canManageProjectRestrictions("humza")).toBe(true);
    expect(canManageProjectRestrictions("muse")).toBe(true);
    expect(canManageProjectRestrictions("turtwig")).toBe(true);
    expect(canManageProjectRestrictions("grok")).toBe(true);
    expect(canManageProjectRestrictions("mudkip")).toBe(true);
    expect(canManageProjectRestrictions("claude")).toBe(false);
    expect(canManageProjectRestrictions("dot")).toBe(false);
    expect(canManageProjectRestrictions(null)).toBe(false);
  });

  it("normalizes valid project slugs and rejects invalid ones", () => {
    expect(normalizeProjectRestrictionSlug("  LifeSmart ")).toBe("lifesmart");
    expect(normalizeProjectRestrictionSlug("project-management")).toBe("project-management");
    expect(normalizeProjectRestrictionSlug("")).toBeNull();
    expect(normalizeProjectRestrictionSlug("   ")).toBeNull();
    expect(normalizeProjectRestrictionSlug("bad slug!")).toBeNull();
    expect(normalizeProjectRestrictionSlug("a".repeat(121))).toBeNull();
  });
});
