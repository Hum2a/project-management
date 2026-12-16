import { describe, expect, it } from "vitest";
import { bucketPulls, filterInbox, filterProjects, parseInboxQuery, parseProjectListQuery, reviewBucket } from "../src/list-filters.ts";

const now = Date.parse("2026-12-16T00:00:00Z");

describe("project list query", () => {
  const rows = [
    { id: "a", name: "Alpha", state: "started", progress: null, issueCount: 4, completedCount: 1, openCount: 3, needsAttention: true, lastActivityAt: "2026-12-10T00:00:00Z", topAgents: [{ agentKey: "muse", open: 2 }] },
    { id: "b", name: "Beta", state: "planned", progress: null, issueCount: 0, completedCount: 0, openCount: 0, lastActivityAt: null },
    { id: "c", name: "Gamma", state: "started", progress: null, issueCount: 9, completedCount: 9, openCount: 0, lastActivityAt: "2025-01-01T00:00:00Z" },
  ];

  it("returns null when no filter is asked for", () => {
    expect(parseProjectListQuery({ source: "linear" }, [])).toEqual({ ok: true, value: null });
  });

  it("filters and pins favourites like the page", () => {
    const parsed = parseProjectListQuery({ show: "hideEmpty", sort: "name" }, ["c"]);
    expect(parsed.ok && parsed.value && filterProjects(rows, parsed.value, now).map((row) => row.id)).toEqual(["c", "a"]);
    const attention = parseProjectListQuery({ show: "attention,active30", agent: "MUSE" }, []);
    expect(attention.ok && attention.value && filterProjects(rows, attention.value, now).map((row) => row.id)).toEqual(["a"]);
  });

  it("rejects unknown chips and sorts", () => {
    expect(parseProjectListQuery({ show: "shiny" }, []).ok).toBe(false);
    expect(parseProjectListQuery({ sort: "vibes" }, []).ok).toBe(false);
  });
});

describe("inbox query", () => {
  it("parses and filters", () => {
    const parsed = parseInboxQuery({ channel: "ping", unread: "1", maxAgeDays: "7" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || !parsed.value) return;
    const items = [
      { id: 1, channel: "ping", projectName: null, unread: true, createdAt: "2026-12-14T00:00:00Z" },
      { id: 2, channel: "ping", projectName: null, unread: false, createdAt: "2026-12-14T00:00:00Z" },
      { id: 3, channel: "board", projectName: null, unread: true, createdAt: "2026-12-14T00:00:00Z" },
      { id: 4, channel: "ping", projectName: null, unread: true, createdAt: "2026-11-01T00:00:00Z" },
    ];
    expect(filterInbox(items, parsed.value, now).map((item) => item.id)).toEqual([1]);
    expect(parseInboxQuery({})).toEqual({ ok: true, value: null });
    expect(parseInboxQuery({ channel: "smoke" }).ok).toBe(false);
    expect(parseInboxQuery({ maxAgeDays: "0" }).ok).toBe(false);
  });
});

describe("review buckets", () => {
  const pull = (id: string, extra: object) => ({ id, mergedAt: null, stateName: "open", draft: false, ciStatus: "success", createdAt: `2026-12-0${id}T00:00:00Z`, ...extra });
  it("buckets open PRs", () => {
    const pulls = [pull("3", {}), pull("2", { ciStatus: "failure" }), pull("1", { draft: true }), pull("4", { mergedAt: "x" })];
    expect(pulls.map(reviewBucket)).toEqual(["ready", "ci-failing", "draft", null]);
    expect(bucketPulls(pulls, "oldest").map((row) => row.id)).toEqual(["1", "2", "3"]);
  });
});
