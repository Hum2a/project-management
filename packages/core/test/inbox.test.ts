import { describe, expect, it } from "vitest";
import {
  defaultNotificationPreferences,
  deliveryDecision,
  inQuietHours,
  parseBoardReaction,
  parseInboxStateAction,
  parseNotificationPreferences,
  ticketHref,
  ticketRefParts,
} from "../src/inbox.ts";
import {
  blockerDigestMessage,
  blockerPingPriority,
  groupBlockerTargetsByRecipient,
  parsePingListQuery,
  type BlockerPingTarget,
} from "../src/pings.ts";
import { parseBoardListQuery } from "../src/board.ts";

const NOW = Date.parse("2026-12-16T12:00:00.000Z");

describe("ticketRefParts (PRJ-698)", () => {
  it("turns raw display ids into human keys with lookup variants", () => {
    expect(ticketRefParts("linear:ADE-66")).toEqual({
      key: "ADE-66", displayId: "linear:ADE-66", source: "linear",
      variants: ["linear:ADE-66", "ADE-66"],
    });
    expect(ticketRefParts("projects:PRJ-698")?.key).toBe("PRJ-698");
    expect(ticketRefParts("github:Hum2a/project-management#217")?.key).toBe("Hum2a/project-management#217");
    expect(ticketRefParts("ADE-66")?.key).toBe("ADE-66");
    expect(ticketRefParts(null)).toBeNull();
    expect(ticketHref("linear:ADE-66")).toBe("/issues/linear%3AADE-66");
  });
});

describe("blocker digest + priority (PRJ-698)", () => {
  const target = (key: string, blockedCount: number): BlockerPingTarget => ({
    blockerId: key, blockerKey: key, blockerTitle: `Title ${key}`, agent: "humza",
    blocked: Array.from({ length: blockedCount }, (_, i) => ({
      id: `${key}-${i}`, key: `ADE-${100 + i}`, title: `Waiting ${i}`, agent: "dot",
    })),
  });

  it("priority scales with unblock count", () => {
    expect(blockerPingPriority(1)).toBe("normal");
    expect(blockerPingPriority(2)).toBe("high");
    expect(blockerPingPriority(4)).toBe("high");
    expect(blockerPingPriority(5)).toBe("urgent");
  });

  it("coalesces several blockers into one ranked digest", () => {
    const message = blockerDigestMessage([target("ADE-1", 1), target("ADE-2", 3)]);
    expect(message).toContain("2 of your tickets are blocking 4 open tickets");
    // Biggest unblock first.
    expect(message.indexOf("ADE-2")).toBeLessThan(message.indexOf("ADE-1"));
    expect(message).toContain("blocks ADE-100 “Waiting 0” +2 more");
    expect(message).toContain("/blockers");
    expect(message.length).toBeLessThanOrEqual(2000);
  });

  it("groups by recipient", () => {
    const grouped = groupBlockerTargetsByRecipient([
      target("ADE-1", 1),
      { ...target("ADE-2", 1), agent: "grok" },
      target("ADE-3", 1),
    ]);
    expect(grouped.get("humza")).toHaveLength(2);
    expect(grouped.get("grok")).toHaveLength(1);
  });
});

describe("parseInboxStateAction (PRJ-699)", () => {
  it("accepts bulk ids and all, defaults snooze to 4 hours", () => {
    const parsed = parseInboxStateAction({ action: "snooze", ids: ["p-1", "p-2"] }, "turtwig", NOW);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.agent).toBe("muse");
    expect(parsed.value.snoozedUntil).toBe(new Date(NOW + 4 * 3_600_000).toISOString());
    expect(parseInboxStateAction({ action: "archive", all: true }, "muse", NOW)).toMatchObject({ ok: true });
    expect(parseInboxStateAction({ action: "star", ids: ["a"], snoozeMinutes: 60 }, "muse", NOW))
      .toMatchObject({ ok: true, value: { snoozedUntil: null } });
  });

  it("rejects bad actions, mixed ids/all, other agents and silly snoozes", () => {
    expect(parseInboxStateAction({ action: "delete", ids: ["a"] }, "muse", NOW)).toMatchObject({ ok: false, status: 400 });
    expect(parseInboxStateAction({ action: "read", ids: ["a"], all: true }, "muse", NOW)).toMatchObject({ ok: false });
    expect(parseInboxStateAction({ action: "read" }, "muse", NOW)).toMatchObject({ ok: false });
    expect(parseInboxStateAction({ action: "read", ids: ["a"], agent: "grok" }, "muse", NOW)).toMatchObject({ ok: false, status: 403 });
    expect(parseInboxStateAction({ action: "snooze", ids: ["a"], snoozeMinutes: 1 }, "muse", NOW)).toMatchObject({ ok: false });
    expect(parseInboxStateAction({ action: "snooze", ids: ["a"], snoozedUntil: "2020-01-01T00:00:00Z" }, "muse", NOW)).toMatchObject({ ok: false });
  });

  it("validates reactions", () => {
    expect(parseBoardReaction({ reaction: "ack" })).toEqual({ ok: true, value: { reaction: "ack", remove: false } });
    expect(parseBoardReaction({ reaction: "party" })).toMatchObject({ ok: false, status: 400 });
  });
});

describe("list query filters (PRJ-699)", () => {
  it("parses ping kind/priority/q/ticket/state/sort", () => {
    const parsed = parsePingListQuery({
      for: "humza", kind: "blocked", priority: "high", q: "ADE", ticket: "ADE-66",
      autoSource: "blocker", state: "starred", sort: "priority",
    });
    expect(parsed).toMatchObject({
      ok: true,
      value: { viewer: "humza", kind: "blocked", priority: "high", q: "ADE", ticket: "ADE-66", state: "starred", sort: "priority", context: true },
    });
    expect(parsePingListQuery({ state: "archived" })).toMatchObject({ ok: false, status: 400 });
    expect(parsePingListQuery({ for: "humza", state: "bogus" })).toMatchObject({ ok: false });
    expect(parsePingListQuery({ for: "humza", sort: "bogus" })).toMatchObject({ ok: false });
  });

  it("parses board q/ticket/parent/state/sort", () => {
    const parsed = parseBoardListQuery({
      for: "humza", q: "deploy", ticket: "PRJ-698", parentId: "post-1", replies: "1",
      state: "pinned", sort: "pinned_first",
    });
    expect(parsed).toMatchObject({
      ok: true,
      value: { viewer: "humza", q: "deploy", ticket: "PRJ-698", parentId: "post-1", replies: true, state: "pinned", sort: "pinned_first" },
    });
    expect(parseBoardListQuery({ state: "snoozed" })).toMatchObject({ ok: false });
  });
});

describe("notification preferences (PRJ-700)", () => {
  it("parses updates and keeps omitted fields", () => {
    const current = defaultNotificationPreferences("humza");
    const parsed = parseNotificationPreferences({
      quietHours: { start: "22:00", end: "07:00", timezone: "Europe/London" },
      digestMode: "daily", minPriority: "high", kinds: { blocked: false },
    }, "humza", current);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toMatchObject({
      quietStart: "22:00", quietEnd: "07:00", digestMode: "daily", minPriority: "high",
      kinds: { blocked: false },
    });
    expect(parseNotificationPreferences({ quietHours: { start: "25:00", end: "07:00" } }, "humza", current))
      .toMatchObject({ ok: false });
    expect(parseNotificationPreferences({ digestMode: "hourly" }, "humza", current)).toMatchObject({ ok: false });
    expect(parseNotificationPreferences({ timezone: "Mars/Olympus" }, "humza", current)).toMatchObject({ ok: false });
  });

  it("quiet hours wrap past midnight in the preference timezone", () => {
    const prefs = { quietStart: "22:00", quietEnd: "07:00", timezone: "Europe/London" };
    expect(inQuietHours(prefs, Date.parse("2026-12-16T23:30:00.000Z"))).toBe(true);
    expect(inQuietHours(prefs, Date.parse("2026-12-16T12:00:00.000Z"))).toBe(false);
    expect(inQuietHours({ quietStart: null, quietEnd: null, timezone: "Europe/London" }, NOW)).toBe(false);
  });

  it("delivery: toggles/min-priority suppress, digest/quiet defer, urgent breaks through", () => {
    const base = defaultNotificationPreferences("humza");
    expect(deliveryDecision(base, { kind: "blocked", priority: "normal", rule: "blocker" }, NOW)).toBe("deliver");
    expect(deliveryDecision({ ...base, kinds: { blocked: false } }, { kind: "blocked", priority: "urgent" }, NOW)).toBe("suppress");
    expect(deliveryDecision({ ...base, rules: { blocker: false } }, { kind: "blocked", priority: "high", rule: "blocker" }, NOW)).toBe("suppress");
    expect(deliveryDecision({ ...base, minPriority: "high" }, { kind: "blocked", priority: "normal" }, NOW)).toBe("suppress");
    expect(deliveryDecision({ ...base, digestMode: "daily" }, { kind: "blocked", priority: "high" }, NOW)).toBe("digest");
    expect(deliveryDecision({ ...base, digestMode: "off" }, { kind: "blocked", priority: "high" }, NOW)).toBe("suppress");
    const quiet = { ...base, quietStart: "22:00", quietEnd: "07:00" };
    const night = Date.parse("2026-12-16T23:30:00.000Z");
    expect(deliveryDecision(quiet, { kind: "blocked", priority: "high" }, night)).toBe("digest");
    expect(deliveryDecision(quiet, { kind: "blocked", priority: "urgent" }, night)).toBe("deliver");
  });
});
