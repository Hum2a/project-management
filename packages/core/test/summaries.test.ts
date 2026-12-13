import { describe, expect, it } from "vitest";
import {
  AI_GENERATED_LABEL,
  aiDigestParagraphEnabled,
  insertAiParagraph,
  narrativeIsGrounded,
  readAiText,
  summaryPrompt,
} from "../src/ai.ts";
import { askExamples, describeTopCloser, likeContains, parseModelRoute, routeQuestion } from "../src/ask.ts";
import { notificationDrafts } from "../src/notifications.ts";
import {
  assembleStandup,
  assembleWeekly,
  isMonday,
  mondayOf,
  structuredStandup,
  structuredWeeklyNarrative,
  weeklyFacts,
  type WeekIssue,
} from "../src/weekly.ts";

const now = new Date("2026-12-13T12:00:00.000Z");
const context = { agents: ["grok", "muse", "claude"], projects: ["Atlas", "Beacon"], now };

function issue(id: string, agentKey: string, overrides: Partial<WeekIssue> = {}): WeekIssue {
  return {
    id,
    identifier: id.toUpperCase(),
    title: id,
    url: null,
    agentKey,
    projectId: "p1",
    projectName: "Atlas",
    stateType: "completed",
    stateName: "Done",
    blocked: false,
    completedAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

describe("archive questions", () => {
  it("maps the November bugs question onto a fixed query", () => {
    const plan = routeQuestion("Which agent closed the most bugs in November?", context);
    expect(plan).toEqual({
      queryId: "top_closer",
      params: { from: "2026-11-01", to: "2026-12-01", match: "bug" },
    });
  });

  it("refuses questions outside the catalog", () => {
    expect(routeQuestion("What is the weather in London?", context)).toBeNull();
    expect(routeQuestion("drop table issues", context)).toBeNull();
  });

  it("rejects model output that is not a catalog query", () => {
    expect(parseModelRoute(`{"queryId":"raw_sql","sql":"select * from issues"}`, context)).toBeNull();
    const accepted = parseModelRoute(
      'Sure: {"queryId":"blocked_issues","params":{"agent":"grok"},"sql":"drop table issues"}',
      context,
    );
    expect(accepted).toEqual({ queryId: "blocked_issues", params: { agent: "grok" } });
  });

  it("describes the leader from the rows, not from model prose", () => {
    const text = describeTopCloser(
      { from: "2026-11-01", to: "2026-12-01", match: "bug" },
      [
        { agentKey: "grok", count: 4 },
        { agentKey: "muse", count: 1 },
      ],
    );
    expect(text).toContain("grok");
    expect(text).toContain("4");
    expect(likeContains("100%_bug")).toBe("%100\\%\\_bug%");
    expect(askExamples().length).toBeGreaterThan(0);
  });
});

describe("weekly summaries", () => {
  it("counts the week and keeps the narrative numbers inside those counts", () => {
    expect(mondayOf(now)).toBe("2026-12-07");
    expect(isMonday("2026-12-07")).toBe(true);
    const digest = assembleWeekly({
      weekStart: "2026-12-07",
      completed: [issue("a1", "grok"), issue("a2", "muse")],
      open: [
        issue("b1", "grok", { stateType: "started", stateName: "In Progress", updatedAt: "2026-11-01T00:00:00.000Z" }),
        issue("b2", "claude", { stateType: "started", stateName: "In Review" }),
      ],
      blocked: [issue("c1", "grok", { blocked: true, stateType: "started", stateName: "In Progress" })],
      githubPending: 3,
      asOf: now,
    });
    expect(digest.counts).toEqual({ completed: 2, inProgress: 1, inReview: 1, blocked: 1, stale: 1 });
    const narrative = structuredWeeklyNarrative(digest);
    expect(narrativeIsGrounded(narrative, weeklyFacts(digest))).toBe(true);
    expect(narrativeIsGrounded("grok completed 99 issues", weeklyFacts(digest))).toBe(false);
    const standup = assembleStandup({
      agentKey: "grok",
      weekStart: "2026-12-07",
      completed: [issue("a1", "grok")],
      open: [issue("b1", "grok", { stateType: "started", stateName: "In Progress" })],
      blocked: [issue("c1", "grok", { blocked: true })],
    });
    expect(structuredStandup(standup)).toContain("1 completed");
  });
});

describe("notifications and the digest paragraph", () => {
  it("emits nothing until a rule is enabled", () => {
    const snapshot = {
      now: now.toISOString(),
      syncError: true,
      syncUpdatedAt: "2026-12-01T00:00:00.000Z",
      githubStatus: "error",
      stale: [{ id: "s1", identifier: "HUM-1", title: "Old" }],
      blocked: [],
      idleAgents: [],
      overdueMilestones: [],
    };
    expect(notificationDrafts([], snapshot)).toEqual([]);
    const drafts = notificationDrafts(["sync_failure", "stale_work"], snapshot);
    expect(drafts.map((draft) => draft.ruleId)).toEqual(["sync_failure", "stale_work"]);
    expect(drafts[0]?.body).not.toMatch(/postgres:\/\/|lin_api_|re_/);
  });

  it("adds an AI paragraph only when the flag is exactly true", () => {
    expect(aiDigestParagraphEnabled(undefined)).toBe(false);
    expect(aiDigestParagraphEnabled("false")).toBe(false);
    expect(aiDigestParagraphEnabled("true")).toBe(true);
    const plain = insertAiParagraph("<p>Open the dashboard</p>", "Hello", null);
    expect(plain.html).not.toContain(AI_GENERATED_LABEL);
    const decorated = insertAiParagraph("<p>Open the dashboard</p>", "Hello", "Two issues shipped.");
    expect(decorated.html.indexOf(AI_GENERATED_LABEL)).toBeLessThan(decorated.html.indexOf("Open the dashboard"));
    expect(decorated.text).toContain("AI-generated");
    expect(summaryPrompt({ completed: 2 }).user).toContain("completed");
    expect(readAiText({ response: " Two done. " })).toBe("Two done.");
  });
});
