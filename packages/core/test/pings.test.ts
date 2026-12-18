import { describe, expect, it } from "vitest";
import {
  BLOCKER_PING_COOLDOWN_MS,
  PING_LIMITS,
  blockerPingMessage,
  blockerPingSender,
  evaluatePingGuard,
  parsePingCreate,
  parsePingListQuery,
  parsePingMarkRead,
  pingDedupeKey,
  planBlockerPings,
  type BlockerPingState,
  type BlockerPingTarget,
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
    // PRJ-704: self among others is stripped, others still get the ping.
    const stripped = parsePingCreate({ to: ["dot", "muse"], message: "hi" }, "muse", NOW);
    expect(stripped.ok && stripped.value.recipients).toEqual(["dot"]);
    expect(stripped.ok && stripped.value.suppressedSelf).toBe(true);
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

describe("automatic blocker pings", () => {
  const target = (overrides: Partial<BlockerPingTarget> = {}): BlockerPingTarget => ({
    blockerId: "projects:PRJ-10",
    blockerKey: "PRJ-10",
    blockerTitle: "Fix the migration",
    agent: "grok",
    blocked: [
      { id: "projects:PRJ-11", key: "PRJ-11", title: "Release" },
      { id: "projects:PRJ-12", key: "PRJ-12", title: "Deploy" },
    ],
    ...overrides,
  });

  it("builds a rich message with titles, action and link (PRJ-698)", () => {
    const message = blockerPingMessage(target());
    expect(message).toContain("Action needed: your ticket PRJ-10 “Fix the migration” is blocking 2 open tickets");
    expect(message).toContain("PRJ-11 “Release”");
    expect(message).toContain("PRJ-12 “Deploy”");
    expect(message).toContain("Finish, close or reassign PRJ-10");
    expect(message).toContain("https://projects.humza.website/issues/PRJ-10");
    expect(message.length).toBeLessThanOrEqual(PING_LIMITS.autoMessage);
    const single = blockerPingMessage(target({
      blockerKey: "linear:ADE-66", blockerDisplayId: "linear:ADE-66",
      blockerTitle: "Store accounts", blockerStatus: "Todo", blockerProject: "freeparkingfinder",
      blocked: [{ id: "b", key: "linear:ADE-70", title: "Field test", agent: "dot", status: "Todo" }],
    }));
    // Proper keys, never raw display ids; who is waiting is named.
    expect(single).toContain("ADE-66 “Store accounts” (Todo · freeparkingfinder)");
    expect(single).toContain("ADE-70 “Field test” (waiting: dot · Todo)");
    expect(single).not.toContain("linear:ADE-66 is blocking");
    expect(single).toContain("/issues/linear%3AADE-66");
  });

  it("keeps a large blocked list inside the message limit", () => {
    const blocked = Array.from({ length: 80 }, (_, index) => ({
      id: `issue-${index}`,
      key: `PRJ-${1000 + index}`,
      title: null,
    }));
    const message = blockerPingMessage(target({ blocked }));
    expect(message.length).toBeLessThanOrEqual(PING_LIMITS.autoMessage);
    expect(message).toContain("blocking 80 open tickets");
    expect(message).toContain("more");
  });

  it("uses humza as the system sender unless humza owns the blocker", () => {
    expect(blockerPingSender("grok")).toBe("humza");
    expect(blockerPingSender("humza")).toBe("muse");
  });

  it("sends once per blocked set, again only for new blocked tickets after the cooldown, and clears resolved state", () => {
    const NOW = Date.parse("2026-12-16T09:00:00.000Z");
    const first = planBlockerPings([target()], [], NOW);
    expect(first.send.map((item) => item.blockerKey)).toEqual(["PRJ-10"]);
    expect(first.update).toEqual([]);
    expect(first.clear).toEqual([]);

    const state: BlockerPingState = {
      blockerIssueId: "projects:PRJ-10",
      recipient: "grok",
      notifiedBlockedIds: ["projects:PRJ-11", "projects:PRJ-12"],
      notifiedAt: new Date(NOW - 5 * 60_000).toISOString(),
    };
    const steady = planBlockerPings([target()], [state], NOW);
    expect(steady.send).toEqual([]);
    expect(steady.update).toEqual([]);
    expect(steady.clear).toEqual([]);

    // A new ticket becomes blocked inside the cooldown: wait rather than spam.
    const growth = target({
      blocked: [...target().blocked, { id: "projects:PRJ-13", key: "PRJ-13", title: "New" }],
    });
    const cooling = planBlockerPings([growth], [state], NOW);
    expect(cooling.send).toEqual([]);

    const afterCooldown = planBlockerPings([growth], [state], NOW + BLOCKER_PING_COOLDOWN_MS);
    expect(afterCooldown.send).toHaveLength(1);
    expect(afterCooldown.send[0]?.blocked.map((item) => item.key)).toContain("PRJ-13");

    // A blocked ticket closing shrinks the state silently, without another ping.
    const shrunk = target({ blocked: [target().blocked[0]!] });
    const shrink = planBlockerPings([shrunk], [state], NOW + BLOCKER_PING_COOLDOWN_MS * 2);
    expect(shrink.send).toEqual([]);
    expect(shrink.update).toMatchObject([{ blockerIssueId: "projects:PRJ-10", recipient: "grok", notifiedBlockedIds: ["projects:PRJ-11"] }]);

    // Resolved: no longer a blocker, state is cleared so a regression notifies again.
    const resolved = planBlockerPings([], [state], NOW);
    expect(resolved.clear).toEqual([{ blockerIssueId: "projects:PRJ-10", recipient: "grok" }]);
  });

  it("does not ping unassigned blockers or duplicate targets", () => {
    const plan = planBlockerPings(
      [target({ agent: "" }), target(), target()],
      [],
      Date.parse("2026-12-16T09:00:00.000Z"),
    );
    expect(plan.send).toHaveLength(1);
    expect(plan.send[0]?.agent).toBe("grok");
  });
});

describe("awaiting-receipt ageing (PRJ-987)", () => {
  const now = Date.parse("2026-12-18T12:00:00.000Z");
  const ping = (overrides: Record<string, unknown> = {}) => ({
    id: "ping-old",
    from: "grok",
    to: "muse",
    kind: "question",
    message: "still waiting?",
    ticket: "PRJ-9",
    createdAt: "2026-12-18T09:30:00.000Z",
    readAt: null,
    receiptConfirmedAt: null,
    record: "ping",
    ...overrides,
  });

  it("lists unread unconfirmed agent pings over an hour old, oldest first, naming who owes", async () => {
    const { awaitingReceipts, waitingLabel } = await import("../src/pings.ts");
    const result = awaitingReceipts([
      ping({ id: "newer", createdAt: "2026-12-18T10:30:00.000Z" }),
      ping(),
      ping({ id: "fresh", createdAt: "2026-12-18T11:30:00.000Z" }),
      ping({ id: "exactly-hour", createdAt: "2026-12-18T11:00:00.000Z" }),
    ], now);
    expect(result.map((item) => item.id)).toEqual(["ping-old", "newer"]);
    expect(result[0]).toMatchObject({ from: "grok", to: "muse", owedBy: "muse", waitingMinutes: 150 });
    expect(waitingLabel(result[0]?.ageMs ?? 0)).toBe("2h 30m");
    expect(waitingLabel(26 * 3_600_000)).toBe("1d 2h");
  });

  it("excludes Humza pings and clears once read or receipt-confirmed", async () => {
    const { awaitingReceipts } = await import("../src/pings.ts");
    expect(awaitingReceipts([
      ping({ id: "from-humza", from: "humza" }),
      ping({ id: "to-humza", to: "humza" }),
      ping({ id: "read", readAt: "2026-12-18T10:00:00.000Z" }),
      ping({ id: "confirmed", receiptConfirmedAt: "2026-12-18T10:00:01.000Z" }),
      ping({ id: "log", record: "log" }),
      ping({ id: "expired", expiresAt: "2026-12-18T11:00:00.000Z" }),
      ping({ id: "archived", archivedAt: "2026-12-18T10:00:00.000Z" }),
    ], now)).toEqual([]);
  });
});
