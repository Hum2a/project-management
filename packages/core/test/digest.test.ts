import { describe, expect, it } from "vitest";
import {
  DIGEST_AGENTS,
  DIGEST_HTML_MAX_BYTES,
  DIGEST_HIGHLIGHTS,
  assembleDigest,
  canClaimDigestSend,
  digestForceFlag,
  digestRecipients,
  digestSkipReason,
  formatDigestDate,
  londonCalendarDate,
  londonDayBounds,
  londonHour,
  renderDigestHtml,
  renderDigestText,
  resolveDigestDate,
  shouldSendDigestCron,
  type DigestEventInput,
  type DigestIssueRef,
  type DigestStartedCandidate,
} from "../src/digest.ts";

function boundsMatchCalendar(date: string) {
  const bounds = londonDayBounds(date);
  expect(londonCalendarDate(new Date(bounds.start))).toBe(date);
  expect(londonCalendarDate(new Date(Date.parse(bounds.end) - 1))).toBe(date);
  expect(londonCalendarDate(new Date(bounds.end))).not.toBe(date);
  expect(londonHour(new Date(bounds.start))).toBe(0);
}

function issue(agentKey: string | null, identifier: string, title: string, projectName: string | null, id = identifier): DigestIssueRef {
  return {
    id,
    identifier,
    title,
    url: `https://linear.app/issue/${identifier}`,
    projectName,
    agentKey,
  };
}

function stateEvent(
  id: string,
  agentKey: string,
  identifier: string,
  title: string,
  projectName: string,
  from: { type: string; name: string } | null,
  to: { type: string; name: string } | null,
): DigestEventInput {
  return {
    id,
    eventType: "state_changed",
    occurredAt: `2026-12-13T12:00:00.000Z`,
    payload: { from, to },
    issue: issue(agentKey, identifier, title, projectName),
  };
}

describe("London digest day", () => {
  it("uses UTC midnight through the next midnight in GMT", () => {
    expect(londonDayBounds("2026-01-15")).toEqual({
      start: "2026-01-15T00:00:00.000Z",
      end: "2026-01-16T00:00:00.000Z",
    });
    boundsMatchCalendar("2026-01-15");
    expect(londonCalendarDate(new Date("2026-01-15T23:30:00.000Z"))).toBe("2026-01-15");
    expect(londonCalendarDate(new Date("2026-01-16T00:30:00.000Z"))).toBe("2026-01-16");
  });

  it("shifts the calendar day an hour earlier during BST", () => {
    expect(londonDayBounds("2026-07-15")).toEqual({
      start: "2026-07-14T23:00:00.000Z",
      end: "2026-07-15T23:00:00.000Z",
    });
    boundsMatchCalendar("2026-07-15");
    expect(londonCalendarDate(new Date("2026-07-14T22:30:00.000Z"))).toBe("2026-07-14");
    expect(londonCalendarDate(new Date("2026-07-14T23:30:00.000Z"))).toBe("2026-07-15");
    expect(londonCalendarDate(new Date("2026-07-15T22:30:00.000Z"))).toBe("2026-07-15");
    expect(londonCalendarDate(new Date("2026-07-15T23:30:00.000Z"))).toBe("2026-07-16");
  });

  it("keeps the spring-forward day at 23 hours and the fall-back day at 25", () => {
    expect(londonDayBounds("2026-03-29")).toEqual({
      start: "2026-03-29T00:00:00.000Z",
      end: "2026-03-29T23:00:00.000Z",
    });
    expect(londonDayBounds("2026-10-25")).toEqual({
      start: "2026-10-24T23:00:00.000Z",
      end: "2026-10-26T00:00:00.000Z",
    });
    boundsMatchCalendar("2026-03-29");
    boundsMatchCalendar("2026-10-25");
  });

  it("sends only when the London hour is 22, in both GMT and BST", () => {
    expect(londonHour(new Date("2026-01-15T22:00:00.000Z"))).toBe(22);
    expect(shouldSendDigestCron(new Date("2026-01-15T22:00:00.000Z"))).toBe(true);
    expect(shouldSendDigestCron(new Date("2026-01-15T22:45:00.000Z"))).toBe(true);
    expect(shouldSendDigestCron(new Date("2026-01-15T21:00:00.000Z"))).toBe(false);
    expect(shouldSendDigestCron(new Date("2026-01-15T03:00:00.000Z"))).toBe(false);

    expect(londonHour(new Date("2026-07-15T21:00:00.000Z"))).toBe(22);
    expect(shouldSendDigestCron(new Date("2026-07-15T21:00:00.000Z"))).toBe(true);
    expect(shouldSendDigestCron(new Date("2026-07-15T21:45:00.000Z"))).toBe(true);
    expect(shouldSendDigestCron(new Date("2026-07-15T22:00:00.000Z"))).toBe(false);
    expect(shouldSendDigestCron(new Date("2026-07-15T20:45:00.000Z"))).toBe(false);
  });

  it("formats the subject date as Sun 13 Dec", () => {
    expect(formatDigestDate("2026-12-13")).toBe("Sun 13 Dec");
  });
});

describe("digest send guard", () => {
  it("claims a new day or a failure, and refuses a second success unless forced", () => {
    expect(canClaimDigestSend(null, false)).toBe(true);
    expect(canClaimDigestSend({ status: "failed" }, false)).toBe(true);
    expect(canClaimDigestSend({ status: "sending" }, false)).toBe(false);
    expect(canClaimDigestSend({ status: "sending", sentAt: "2026-12-13T22:00:00.000Z" }, false, new Date("2026-12-13T22:05:00.000Z"))).toBe(false);
    expect(canClaimDigestSend({ status: "sending", sentAt: "2026-12-13T22:00:00.000Z" }, false, new Date("2026-12-13T22:10:00.000Z"))).toBe(true);
    expect(canClaimDigestSend({ status: "sent", sentAt: "2026-12-13T22:00:00.000Z" }, false, new Date("2026-12-13T23:00:00.000Z"))).toBe(false);
    expect(canClaimDigestSend({ status: "sent" }, false)).toBe(false);
    expect(canClaimDigestSend({ status: "sent" }, true)).toBe(true);
    expect(canClaimDigestSend({ status: "sending" }, true)).toBe(true);
  });

  it("treats overlapping claims as a single winner", () => {
    let row: { status: string } | null = null;
    const claim = (force: boolean) => {
      if (!canClaimDigestSend(row, force)) return false;
      row = { status: "sending" };
      return true;
    };
    expect(claim(false)).toBe(true);
    expect(claim(false)).toBe(false);
    row = { status: "failed" };
    expect(claim(false)).toBe(true);
    row = { status: "sent" };
    expect(claim(false)).toBe(false);
    expect(claim(true)).toBe(true);
  });

  it("is off unless DIGEST_ENABLED is exactly true and the address settings exist", () => {
    expect(digestSkipReason({})).toBe("DIGEST_ENABLED is not true");
    expect(
      digestSkipReason({
        DIGEST_ENABLED: "false",
        DIGEST_TO: "ops@example.com",
        DIGEST_FROM: "reports@example.com",
        RESEND_API_KEY: "re_test",
      }),
    ).toBe("DIGEST_ENABLED is not true");
    expect(digestSkipReason({ DIGEST_ENABLED: "TRUE", DIGEST_TO: "ops@example.com", DIGEST_FROM: "reports@example.com", RESEND_API_KEY: "re_test" })).toBe(
      "DIGEST_ENABLED is not true",
    );
    expect(digestSkipReason({ DIGEST_ENABLED: "true" })).toBe("DIGEST_TO is not set");
    expect(digestSkipReason({ DIGEST_ENABLED: "true", DIGEST_TO: "   " })).toBe("DIGEST_TO is not set");
    expect(digestSkipReason({ DIGEST_ENABLED: "true", DIGEST_TO: "ops@example.com" })).toBe("DIGEST_FROM is not set");
    expect(digestSkipReason({ DIGEST_ENABLED: "true", DIGEST_TO: "ops@example.com", DIGEST_FROM: "reports@example.com" })).toBe(
      "RESEND_API_KEY is not set",
    );
    expect(
      digestSkipReason({
        DIGEST_ENABLED: "true",
        DIGEST_TO: "ops@example.com",
        DIGEST_FROM: "reports@example.com",
        RESEND_API_KEY: "re_test",
      }),
    ).toBeNull();
  });

  it("reads recipients and the force flag strictly", () => {
    expect(digestRecipients(" one@example.com, two@example.com ")).toEqual(["one@example.com", "two@example.com"]);
    expect(digestForceFlag(true)).toBe(true);
    expect(digestForceFlag("true")).toBe(false);
    expect(digestForceFlag(1)).toBe(false);
    expect(digestForceFlag(undefined)).toBe(false);
    expect(resolveDigestDate(undefined, new Date("2026-01-15T22:30:00.000Z"))).toEqual({ ok: true, date: "2026-01-15" });
    expect(resolveDigestDate("2026-07-15", new Date())).toEqual({ ok: true, date: "2026-07-15" });
    expect(resolveDigestDate("2026-02-31", new Date()).ok).toBe(false);
    expect(resolveDigestDate("13 Dec", new Date()).ok).toBe(false);
  });
});

describe("digest grouping", () => {
  const startedFallback: DigestStartedCandidate = {
    ...issue("muse", "HUM-10", "No history", "Atlas"),
    stateType: "started",
    stateName: "In Progress",
  };
  const reviewFallback: DigestStartedCandidate = {
    ...issue("claude", "HUM-11", "Review only", "Atlas"),
    stateType: "started",
    stateName: "In Review",
  };

  const model = assembleDigest({
    date: "2026-12-13",
    completed: [
      issue("agent:Grok", "HUM-2", "Fix cron", "Atlas"),
      issue("grok", "HUM-1", "Ship digest", "Atlas"),
      issue("muse", "HUM-3", "Write copy", "Beacon"),
      issue("grok", "HUM-1", "Ship digest again", "Atlas"),
    ],
    created: [issue("grok", "HUM-4", "Follow up", "Atlas"), issue("dot", "HUM-5", "New bug", "Beacon")],
    events: [
      stateEvent("e1", "grok", "HUM-6", "Queue", "Atlas", { type: "unstarted", name: "Todo" }, { type: "started", name: "In Progress" }),
      stateEvent("e1b", "grok", "HUM-6", "Queue", "Atlas", { type: "backlog", name: "Backlog" }, { type: "started", name: "In Progress" }),
      stateEvent("e2", "muse", "HUM-7", "Review me", "Atlas", { type: "started", name: "In Progress" }, { type: "started", name: "In Review" }),
      stateEvent("e3", "claude", "HUM-8", "Drop", "Beacon", { type: "unstarted", name: "Todo" }, { type: "canceled", name: "Cancelled" }),
      stateEvent("e5", "dot", "HUM-12", "Back to work", "Beacon", { type: "started", name: "In Review" }, { type: "started", name: "In Progress" }),
      {
        id: "e4",
        eventType: "agent_changed",
        occurredAt: "2026-12-13T15:00:00.000Z",
        payload: { from: "dot", to: "grok" },
        issue: issue("grok", "HUM-9", "Handoff", "Atlas"),
      },
      {
        id: "e6",
        eventType: "priority_changed",
        occurredAt: "2026-12-13T16:00:00.000Z",
        payload: { from: 3, to: 1 },
        issue: issue("grok", "HUM-1", "Ship digest", "Atlas"),
      },
    ],
    startedCandidates: [
      startedFallback,
      { ...issue("grok", "HUM-6", "Queue", "Atlas"), stateType: "started", stateName: "In Progress" },
      reviewFallback,
    ],
    comments: [
      {
        id: "c1",
        issue: issue("grok", "HUM-1", "Ship digest", "Atlas"),
        userName: "Ada",
        body: "Picked up by agent:grok\n\nWorking on the mailer.",
        createdAt: "2026-12-13T18:00:00.000Z",
      },
    ],
    openInProgress: [
      { agentKey: "grok", count: 3 },
      { agentKey: "muse", count: 1 },
      { agentKey: "dot", count: 2 },
      { agentKey: "agent:humza", count: 0 },
    ],
  });

  it("groups work by agent and keeps quiet agents for the end", () => {
    expect(model.agents.map((agent) => agent.agentKey)).toEqual(["grok", "muse", "dot", "claude"]);
    const grok = model.agents[0];
    expect(grok?.completed.map((item) => item.identifier)).toEqual(["HUM-1", "HUM-2"]);
    expect(grok?.created.map((item) => item.identifier)).toEqual(["HUM-4"]);
    expect(grok?.started.map((item) => item.identifier)).toEqual(["HUM-6"]);
    expect(grok?.comments[0]?.snippet).toBe("Picked up by agent:grok Working on the mailer.");
    expect(grok?.notable.map((item) => item.summary)).toEqual(["Reassigned from dot to grok"]);
    expect(grok?.openInProgress).toBe(3);

    const muse = model.agents[1];
    expect(muse?.started.map((item) => item.identifier)).toEqual(["HUM-10"]);
    expect(muse?.notable.map((item) => item.summary)).toEqual(["Moved to In Review"]);

    const dot = model.agents[2];
    expect(dot?.started.map((item) => item.identifier)).toEqual(["HUM-12"]);
    expect(dot?.created.map((item) => item.identifier)).toEqual(["HUM-5"]);

    expect(model.agents[3]?.notable.map((item) => item.summary)).toEqual(["Canceled (Cancelled)"]);
    expect(model.agents[3]?.started).toEqual([]);

    expect(model.quietAgents.map((agent) => agent.agentKey)).toEqual(
      DIGEST_AGENTS.filter((key) => !["grok", "muse", "dot", "claude"].includes(key)),
    );
    expect(model.quietAgents.find((agent) => agent.agentKey === "humza")?.openInProgress).toBe(0);
    expect(model.projects).toEqual([
      { name: "Atlas", completed: 2, created: 1, started: 2 },
      { name: "Beacon", completed: 1, created: 1, started: 1 },
    ]);
    expect(model.totals).toMatchObject({ completed: 3, created: 2, comments: 1, completingAgents: 2 });
    expect(model.hasActivity).toBe(true);
  });

  it("renders a Linear-like mail with dashboard and agent links", () => {
    expect(model.subject).toBe("Agent report: Sun 13 Dec — 3 done across 2 agents");
    const html = renderDigestHtml(model);
    const text = renderDigestText(model);
    expect(html).toContain("width=device-width");
    expect(html).toContain("max-width:560px");
    expect(html).toContain("color-scheme");
    expect(html).toContain("https://projects.humza.website");
    expect(html).toContain("https://projects.humza.website/agents/grok");
    expect(html).toContain("https://linear.app/issue/HUM-1");
    expect(html).toContain("Done today");
    expect(html).toContain("Open full report");
    expect(html).not.toContain("Needs your call");
    expect(html).not.toContain("slopbot");
    expect(text).toContain("HUM-1 Ship digest");
    expect(text).toContain("https://projects.humza.website/agents/muse");
    expect(text).toContain("Open full report");
    expect(text).toContain("In progress: 6");
  });

  it("escapes issue titles in HTML", () => {
    const hostile = assembleDigest({
      date: "2026-12-13",
      completed: [issue("grok", "HUM-1", `</a><script>alert("x")</script>`, "Atlas")],
      created: [],
      events: [],
      startedCandidates: [],
      comments: [],
      openInProgress: [],
    });
    const html = renderDigestHtml(hostile);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&quot;x&quot;");
  });

  it("still describes a quiet day", () => {
    const quiet = assembleDigest({
      date: "2026-12-13",
      completed: [],
      created: [],
      events: [],
      startedCandidates: [],
      comments: [],
      openInProgress: [{ agentKey: "grok", count: 2 }],
    });
    expect(quiet.subject).toBe("Agent report: Sun 13 Dec — quiet day");
    expect(quiet.hasActivity).toBe(false);
    expect(quiet.agents).toEqual([]);
    const html = renderDigestHtml(quiet);
    const text = renderDigestText(quiet);
    expect(html).toContain("Nothing finished or opened today");
    expect(html).toContain("https://projects.humza.website/agents/grok");
    expect(html).toContain("Open full report");
    expect(text).toContain("Nothing finished or opened today");
    expect(text).toContain("grok — 0 done, 2 in progress");
    expect(text).not.toContain("HUM-");
  });

  it("builds the sample subject for a full day of completions", () => {
    const agents = ["grok", "muse", "dot", "claude", "antigravity"];
    const completed = Array.from({ length: 24 }, (_, index) =>
      issue(agents[index % agents.length] ?? "grok", `HUM-${index + 1}`, `Task ${index + 1}`, "Atlas"),
    );
    const full = assembleDigest({
      date: "2026-12-13",
      completed,
      created: [],
      events: [],
      startedCandidates: [],
      comments: [],
      openInProgress: [],
    });
    expect(full.subject).toBe("Agent report: Sun 13 Dec — 24 done across 5 agents");
  });

  it("renders the glance layout from a fixture and stays under 100KB", () => {
    const calls = [
      issue("humza", "HUM-90", "Ship the billing change", "Atlas"),
      issue("grok", "HUM-91", "Decision on the archive question", "Beacon"),
    ];
    const fixture = assembleDigest({
      date: "2026-12-13",
      completed: [
        issue("grok", "HUM-1", "Ship digest", "Atlas"),
        issue("grok", "HUM-2", "Fix cron", "Atlas"),
        issue("grok", "HUM-3", "Cover the edge", "Atlas"),
        issue("grok", "HUM-4", "Fourth item", "Atlas"),
        issue("muse", "HUM-5", "Write copy", "Beacon"),
      ],
      created: [issue("dot", "HUM-6", "Opened today", "Beacon")],
      events: [],
      startedCandidates: [],
      comments: [],
      openInProgress: [
        { agentKey: "grok", count: 2 },
        { agentKey: "muse", count: 1 },
        { agentKey: "slopbot", count: 0 },
      ],
      pullsMerged: 2,
      baseline: { done: 1, opened: 2, pullsMerged: 0.5 },
      needsCall: [
        { issue: calls[0]!, reason: "Assigned to you" },
        { issue: calls[1]!, reason: "Flagged for decision" },
      ],
    });
    expect(fixture.glance).toMatchObject({ done: 5, opened: 1, inProgress: 3, pullsMerged: 2 });
    expect(fixture.glance.deltas.done).toBe(4);
    expect(fixture.summary.source).toBe("template");
    expect(fixture.summary.text).toContain("grok led with 4 done");
    const html = renderDigestHtml(fixture);
    const text = renderDigestText(fixture);
    expect(html).toContain("Needs your call");
    expect(html).toContain("Assigned to you");
    expect(html).toContain("Flagged for decision");
    expect(html).toContain("HUM-90");
    expect(html).toContain("#4c8dff");
    expect(html).toContain("+1 more");
    expect(html).not.toContain("HUM-4");
    expect(html).not.toContain("slopbot");
    expect(html).toContain("Open full report");
    expect(html).toContain("+4 vs avg");
    const grokAt = html.indexOf(">grok<");
    const museAt = html.indexOf(">muse<");
    expect(grokAt).toBeGreaterThan(0);
    expect(museAt).toBeGreaterThan(grokAt);
    expect(text).toContain("Needs your call");
    expect(text).toContain("+1 more");
    expect((html.match(/linear\.app\/issue\/HUM-/g) ?? []).length).toBeLessThanOrEqual(
      (DIGEST_HIGHLIGHTS + 2) * 4,
    );
    expect(Buffer.byteLength(html, "utf8")).toBeLessThan(DIGEST_HTML_MAX_BYTES);
    expect(DIGEST_HTML_MAX_BYTES).toBeLessThan(100 * 1024);

    const longTitle = "Rewrite the nightly mail ".repeat(30);
    const crowdedAgents = ["grok", "muse", "dot", "claude", "antigravity", "masterb8er", "bgr8m8", "opencode"];
    const piled = crowdedAgents.flatMap((agent, agentIndex) =>
      Array.from({ length: 40 }, (_, index) =>
        issue(agent, `ID-${agentIndex}-${index}`, longTitle, `Project ${index % 15}`, `${agent}-${index}`),
      ),
    );
    const crowded = assembleDigest({
      date: "2026-12-13",
      completed: piled,
      created: piled.slice(0, 20),
      events: [],
      startedCandidates: [],
      comments: [],
      openInProgress: crowdedAgents.map((agentKey) => ({ agentKey, count: 3 })),
      needsCall: piled.slice(0, 12).map((item) => ({ issue: item, reason: "Assigned to you" })),
    });
    const crowdedHtml = renderDigestHtml(crowded);
    expect(Buffer.byteLength(crowdedHtml, "utf8")).toBeLessThan(DIGEST_HTML_MAX_BYTES);
    expect(crowdedHtml).toContain("+37 more");
  });
});
