import { describe, expect, it } from "vitest";
import {
  PING_LIMITS,
  evaluatePingGuard,
  parsePingCreate,
  parsePingListQuery,
  parsePingMarkRead,
  pingDedupeKey,
  type PingGuardStats,
} from "../src/pings.ts";

const NOW = Date.parse("2026-12-14T17:00:00.000Z");

describe("parsePingCreate", () => {
  it("accepts a minimal ping with defaults and TTL", () => {
    const parsed = parsePingCreate({ to: "grok", message: "CI is red on b8" }, "muse", NOW);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toMatchObject({
      sender: "muse",
      recipients: ["grok"],
      kind: "heads-up",
      priority: "normal",
      ticket: null,
      replyTo: null,
    });
    expect(parsed.value.expiresAt).toBe(new Date(NOW + PING_LIMITS.defaultTtlHours * 3_600_000).toISOString());
  });

  it("canonicalises aliases and dedupes recipients", () => {
    const parsed = parsePingCreate({ to: ["mudkip", "grok", "dot"], message: "hi" }, "turtwig", NOW);
    expect(parsed.ok && parsed.value.sender).toBe("muse");
    expect(parsed.ok && parsed.value.recipients).toEqual(["grok", "dot"]);
  });

  it("rejects self-pings, including via alias", () => {
    expect(parsePingCreate({ to: "muse", message: "hi" }, "muse", NOW)).toMatchObject({ ok: false, status: 400 });
    expect(parsePingCreate({ to: "turtwig", message: "hi" }, "muse", NOW)).toMatchObject({ ok: false, status: 400 });
    expect(parsePingCreate({ to: ["dot", "muse"], message: "hi" }, "muse", NOW)).toMatchObject({ ok: false, status: 400 });
  });

  it("caps fan-out and reserves broadcast for humza", () => {
    const six = ["grok", "dot", "claude", "antigravity", "masterb8er", "bgr8m8"];
    expect(parsePingCreate({ to: six, message: "hi" }, "muse", NOW)).toMatchObject({ ok: false, status: 400 });
    expect(parsePingCreate({ to: "all", message: "hi" }, "muse", NOW)).toMatchObject({ ok: false, status: 403 });
    const broadcast = parsePingCreate({ to: "all", message: "hi" }, "humza", NOW);
    expect(broadcast.ok && broadcast.value.broadcast).toBe(true);
    expect(broadcast.ok && broadcast.value.recipients).not.toContain("humza");
  });

  it("rejects unknown agents, bad kind/priority/message/ticket and impersonation", () => {
    expect(parsePingCreate({ to: "not-a-bot", message: "hi" }, "muse", NOW)).toMatchObject({ ok: false, status: 400 });
    expect(parsePingCreate({ to: "grok", message: "hi", kind: "spam" }, "muse", NOW)).toMatchObject({ ok: false, status: 400 });
    expect(parsePingCreate({ to: "grok", message: "hi", priority: "whenever" }, "muse", NOW)).toMatchObject({ ok: false, status: 400 });
    expect(parsePingCreate({ to: "grok", message: "x".repeat(PING_LIMITS.message + 1) }, "muse", NOW)).toMatchObject({ ok: false, status: 400 });
    expect(parsePingCreate({ to: "grok", message: "hi", ticket: "not a ticket!" }, "muse", NOW)).toMatchObject({ ok: false, status: 400 });
    expect(parsePingCreate({ from: "grok", to: "dot", message: "hi" }, "muse", NOW)).toMatchObject({ ok: false, status: 403 });
    expect(parsePingCreate({ message: "hi" }, "muse", NOW)).toMatchObject({ ok: false, status: 400 });
  });

  it("allows a reply with no explicit recipient and clamps TTL", () => {
    const parsed = parsePingCreate({ replyTo: "abc-123", message: "on it", ttlHours: 10_000 }, "grok", NOW);
    expect(parsed.ok && parsed.value.recipients).toEqual([]);
    expect(parsed.ok && parsed.value.expiresAt).toBe(new Date(NOW + PING_LIMITS.maxTtlHours * 3_600_000).toISOString());
  });
});

describe("parsePingListQuery / parsePingMarkRead", () => {
  it("allows workspace-wide recent pings, validates unread and limit", () => {
    // PRJ-607: no for/from = latest pings across all agents (Mission control).
    expect(parsePingListQuery({})).toMatchObject({ ok: true, value: { viewer: null, sender: null, unread: false } });
    expect(parsePingListQuery({ limit: "8" })).toMatchObject({ ok: true, value: { viewer: null, sender: null, limit: 8 } });
    expect(parsePingListQuery({ unread: "1" })).toMatchObject({ ok: false, status: 400 });
    expect(parsePingListQuery({ for: "not-a-bot" })).toMatchObject({ ok: false, status: 400 });
    expect(parsePingListQuery({ for: "mudkip", unread: "1" })).toMatchObject({ ok: true, value: { viewer: "grok", unread: true } });
    expect(parsePingListQuery({ from: "muse", unread: "1" })).toMatchObject({ ok: false, status: 400 });
    expect(parsePingListQuery({ for: "muse", limit: "9999" })).toMatchObject({ ok: true, value: { limit: PING_LIMITS.listMax } });
  });

  it("scopes mark-read to the token agent", () => {
    expect(parsePingMarkRead({ all: true }, "muse")).toMatchObject({ ok: true, value: { agent: "muse", all: true } });
    expect(parsePingMarkRead({ agent: "grok", all: true }, "muse")).toMatchObject({ ok: false, status: 403 });
    expect(parsePingMarkRead({ ping_ids: ["a", "a", "b"] }, "muse")).toMatchObject({ ok: true, value: { pingIds: ["a", "b"] } });
    expect(parsePingMarkRead({}, "muse")).toMatchObject({ ok: false, status: 400 });
  });
});

describe("pingDedupeKey", () => {
  it("collapses whitespace and case, separates ticket and direction", () => {
    expect(pingDedupeKey("muse", "grok", "CI  is\nred", "PRJ-1")).toBe(pingDedupeKey("muse", "grok", "ci is red", "PRJ-1"));
    expect(pingDedupeKey("muse", "grok", "ci is red", "PRJ-2")).not.toBe(pingDedupeKey("muse", "grok", "ci is red", "PRJ-1"));
    expect(pingDedupeKey("grok", "muse", "ci is red", "PRJ-1")).not.toBe(pingDedupeKey("muse", "grok", "ci is red", "PRJ-1"));
  });
});

const calm: PingGuardStats = {
  depth: 0,
  chainPings: 0,
  senderLast10Min: 0,
  senderLastHour: 0,
  pairLast10Min: 0,
  pairLastHour: 0,
  pairExchangeLast10Min: 0,
  recipientUnread: 0,
  breakerPaused: false,
};

describe("evaluatePingGuard", () => {
  it("allows a calm ping", () => {
    expect(evaluatePingGuard(calm)).toEqual({ allowed: true });
  });

  it("caps depth and chain size", () => {
    expect(evaluatePingGuard({ ...calm, depth: PING_LIMITS.maxDepth })).toEqual({ allowed: true });
    expect(evaluatePingGuard({ ...calm, depth: PING_LIMITS.maxDepth + 1 })).toMatchObject({ allowed: false, status: 409 });
    expect(evaluatePingGuard({ ...calm, chainPings: PING_LIMITS.maxChainPings })).toMatchObject({ allowed: false, status: 409 });
  });

  it("trips the breaker on a fast A↔B exchange and honours an active pause", () => {
    expect(evaluatePingGuard({ ...calm, pairExchangeLast10Min: PING_LIMITS.cyclePer10Min })).toMatchObject({
      allowed: false,
      status: 429,
      tripBreaker: true,
    });
    expect(evaluatePingGuard({ ...calm, breakerPaused: true })).toMatchObject({ allowed: false, status: 429, tripBreaker: false });
  });

  it("rate-limits sender and pair, and caps the unread inbox", () => {
    expect(evaluatePingGuard({ ...calm, senderLast10Min: PING_LIMITS.senderPer10Min })).toMatchObject({ allowed: false, status: 429 });
    expect(evaluatePingGuard({ ...calm, senderLastHour: PING_LIMITS.senderPerHour })).toMatchObject({ allowed: false, status: 429 });
    expect(evaluatePingGuard({ ...calm, pairLast10Min: PING_LIMITS.pairPer10Min })).toMatchObject({ allowed: false, status: 429 });
    expect(evaluatePingGuard({ ...calm, pairLastHour: PING_LIMITS.pairPerHour })).toMatchObject({ allowed: false, status: 429 });
    expect(evaluatePingGuard({ ...calm, recipientUnread: PING_LIMITS.inboxUnreadCap })).toMatchObject({ allowed: false, status: 429 });
  });
});

/**
 * Simulate two agents that auto-reply to every ping they receive — the exact
 * infinite loop Humza wants impossible — against the guard, with counts
 * maintained the way the worker maintains them. It must terminate quickly,
 * by depth cap first, and even a fresh-chain variant must hit rate limits /
 * the breaker instead of running forever.
 */
describe("ping loop simulation", () => {
  it("a reply-chain auto-reply loop terminates at the depth cap", () => {
    let chainPings = 0;
    let depth = 0;
    let sent = 0;
    let lastError = "";
    for (let step = 0; step < 10_000; step += 1) {
      const decision = evaluatePingGuard({ ...calm, depth, chainPings });
      if (!decision.allowed) {
        lastError = decision.error;
        break;
      }
      sent += 1;
      chainPings += 1;
      depth += 1; // the other agent auto-replies in the same chain
    }
    expect(sent).toBe(PING_LIMITS.maxDepth + 1);
    expect(lastError).toContain("too deep");
  });

  it("a fresh-chain auto-reply loop terminates via pair limits and the breaker", () => {
    // Agents dodge the depth cap by starting a new chain every time.
    let pairLast10Min = 0;
    let exchange = 0;
    let breakerPaused = false;
    let sent = 0;
    let tripped = false;
    for (let step = 0; step < 10_000; step += 1) {
      const decision = evaluatePingGuard({
        ...calm,
        depth: 0,
        chainPings: 0,
        senderLast10Min: Math.ceil(sent / 2),
        pairLast10Min: Math.ceil(pairLast10Min / 2),
        pairExchangeLast10Min: exchange,
        breakerPaused,
      });
      if (!decision.allowed) {
        if (decision.tripBreaker) {
          tripped = true;
          breakerPaused = true;
          continue; // even if they keep trying after the trip…
        }
        break; // …the pause / rate limit stops them
      }
      sent += 1;
      pairLast10Min += 1;
      exchange += 1;
    }
    expect(sent).toBeLessThanOrEqual(PING_LIMITS.cyclePer10Min);
    expect(tripped || sent <= PING_LIMITS.pairPer10Min * 2).toBe(true);
  });
});

describe("receipt confirmations to humza", () => {
  const base = {
    id: "ping-1",
    from: "grok",
    to: "muse",
    kind: "review-request",
    message: "please review the capacity pill",
    ticket: "PRJ-9",
    createdAt: "2026-12-15T09:48:00.000Z",
    readAt: "2026-12-15T09:52:00.000Z",
    record: "ping",
  };

  it("only confirms agent-to-agent pings", async () => {
    const { shouldConfirmPingReceipt } = await import("../src/pings.ts");
    expect(shouldConfirmPingReceipt(base)).toBe(true);
    expect(shouldConfirmPingReceipt({ ...base, from: "humza" })).toBe(false);
    expect(shouldConfirmPingReceipt({ ...base, to: "humza" })).toBe(false);
    expect(shouldConfirmPingReceipt({ ...base, record: "log" })).toBe(false);
  });

  it("drafts a humza-only board post naming recipient, sender, kind, ticket and time", async () => {
    const { pingReceiptDraft } = await import("../src/pings.ts");
    const draft = pingReceiptDraft([base], Date.parse("2026-12-15T09:52:00.000Z"));
    expect(draft).toMatchObject({ author: "muse", kind: "update", audience: ["humza"] });
    expect(draft?.title).toContain("muse received grok's review-request ping");
    expect(draft?.body).toContain("ticket PRJ-9");
    expect(draft?.body).toContain("read 2026-12-15T09:52:00.000Z");
    expect(draft?.body).toContain("no ping was sent back");
  });

  it("coalesces a burst into one post listing every ping", async () => {
    const { pingReceiptDraft } = await import("../src/pings.ts");
    const draft = pingReceiptDraft(
      [base, { ...base, id: "ping-2", kind: "done", ticket: null, message: "second" }],
      Date.parse("2026-12-15T09:52:00.000Z"),
    );
    expect(draft?.title).toContain("received 2 pings from grok");
    expect(draft?.body).toContain("ping ping-1");
    expect(draft?.body).toContain("ping ping-2");
    expect(pingReceiptDraft([{ ...base, from: "humza" }])).toBeNull();
  });
});
