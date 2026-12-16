import { describe, expect, it } from "vitest";
import { parseUnblockBody, planUnblock, sameTicketRef } from "../src/unblock.ts";

describe("unblock", () => {
  it("matches refs loosely", () => {
    expect(sameTicketRef("PRJ-12", "prj-12")).toBe(true);
    expect(sameTicketRef("linear:ADE-5", "ADE-5")).toBe(true);
    expect(sameTicketRef("linear:ADE-5", "github:ADE-5")).toBe(false);
    expect(sameTicketRef("PRJ-12", "PRJ-1")).toBe(false);
  });

  it("removes one blocker or all", () => {
    expect(planUnblock(["PRJ-1", "PRJ-2"], "prj-2")).toEqual({ ok: true, keep: ["PRJ-1"], removed: ["PRJ-2"] });
    expect(planUnblock(["PRJ-1", "PRJ-2"], null)).toEqual({ ok: true, keep: [], removed: ["PRJ-1", "PRJ-2"] });
    expect(planUnblock([], null)).toEqual({ ok: true, keep: [], removed: [] });
    expect(planUnblock(["PRJ-1"], "PRJ-9")).toMatchObject({ ok: false, status: 404 });
  });

  it("validates the body", () => {
    expect(parseUnblockBody({})).toEqual({ ok: true, blocker: null });
    expect(parseUnblockBody({ blocker: " PRJ-3 " })).toEqual({ ok: true, blocker: "PRJ-3" });
    expect(parseUnblockBody({ blocker: 3 }).ok).toBe(false);
    expect(parseUnblockBody({ all: true }).ok).toBe(false);
  });
});
