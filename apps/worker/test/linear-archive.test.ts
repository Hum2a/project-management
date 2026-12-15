import { describe, expect, it } from "vitest";
import {
  archiveDoneLinear,
  archiveSweepBoardPost,
  canArchiveLinearDone,
  parseArchiveSweepBody,
} from "../src/linear-archive.ts";
import worker from "../src/index.ts";

interface FakeIssue {
  id: string;
  identifier: string;
  stateName: string;
  stateType: string;
  teamKey: string;
  archivedAt: string | null;
  trashed?: boolean;
  children?: { identifier: string; archivedAt: string | null; stateType: string }[];
  failArchive?: string;
}

function fakeLinear(issues: FakeIssue[]) {
  const mutations: string[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      query: string;
      variables: Record<string, unknown>;
    };
    if (body.query.includes("issueArchive")) {
      const issue = issues.find((item) => item.id === body.variables.id);
      mutations.push(String(body.variables.id));
      if (!issue) {
        return Response.json({ errors: [{ message: "Entity not found" }] }, { status: 400 });
      }
      if (issue.failArchive) {
        return Response.json({ errors: [{ message: issue.failArchive }] }, { status: 400 });
      }
      issue.archivedAt = issue.archivedAt ?? "2026-12-15T10:00:00.000Z";
      return Response.json({
        data: {
          issueArchive: {
            success: true,
            entity: { id: issue.id, identifier: issue.identifier, archivedAt: issue.archivedAt },
          },
        },
      });
    }
    // Done list query: server filters completed; client re-checks name/type.
    const includeArchived = body.variables.includeArchived === true;
    const nodes = issues
      .filter((issue) => issue.stateType === "completed")
      .filter((issue) => includeArchived || !issue.archivedAt)
      .map((issue) => ({
        id: issue.id,
        identifier: issue.identifier,
        archivedAt: issue.archivedAt,
        trashed: issue.trashed ?? false,
        state: { name: issue.stateName, type: issue.stateType },
        team: { key: issue.teamKey, name: `${issue.teamKey} team` },
        children: {
          nodes: (issue.children ?? []).map((child) => ({
            identifier: child.identifier,
            archivedAt: child.archivedAt,
            state: { name: child.stateType === "completed" ? "Done" : "Todo", type: child.stateType },
          })),
        },
      }));
    return Response.json({
      data: { issues: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } },
    });
  }) as typeof fetch;
  return { fetchImpl, mutations };
}

function done(identifier: string, extra: Partial<FakeIssue> = {}): FakeIssue {
  return {
    id: `id-${identifier}`,
    identifier,
    stateName: "Done",
    stateType: "completed",
    teamKey: identifier.split("-")[0],
    archivedAt: null,
    ...extra,
  };
}

const noSleep = async () => {};

describe("linear archive sweep auth and body", () => {
  it("only humza and the co-maintainers may archive", () => {
    expect(canArchiveLinearDone("humza")).toBe(true);
    expect(canArchiveLinearDone("muse")).toBe(true);
    expect(canArchiveLinearDone("grok")).toBe(true);
    for (const agent of ["dot", "claude", "antigravity", "slopbot", ""]) {
      expect(canArchiveLinearDone(agent)).toBe(false);
    }
  });

  it("defaults to dry-run and caps the batch limit", () => {
    expect(parseArchiveSweepBody({})).toEqual({ ok: true, value: { dryRun: true, limit: 35 } });
    expect(parseArchiveSweepBody(null)).toEqual({ ok: true, value: { dryRun: true, limit: 35 } });
    expect(parseArchiveSweepBody({ dryRun: false, limit: 500 })).toEqual({
      ok: true,
      value: { dryRun: false, limit: 35 },
    });
    expect(parseArchiveSweepBody({ dryRun: "yes" }).ok).toBe(false);
    expect(parseArchiveSweepBody({ limit: 0 }).ok).toBe(false);
    expect(parseArchiveSweepBody({ limit: 1.5 }).ok).toBe(false);
  });

  it("rejects an unauthenticated sweep call", async () => {
    const response = await worker.fetch(
      new Request("http://pm.test/api/linear/archive-done", {
        method: "POST",
        body: JSON.stringify({ dryRun: true }),
        headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.20" },
      }),
      {
        DATABASE_URL: "",
        ASSETS: { fetch: async () => new Response("asset") },
      } as never,
    );
    expect(response.status).toBe(401);
  });
});

describe("linear archive sweep", () => {
  it("dry-run counts Done by team and archives nothing", async () => {
    const issues = [
      done("MUD-1"),
      done("MUD-2"),
      done("ADE-1"),
      done("ADE-2", { archivedAt: "2026-11-01T00:00:00.000Z" }),
      done("MUD-3", { stateName: "Cancelled", stateType: "canceled" }),
      done("MUD-4", { stateName: "Shipped" }),
      done("MUD-5", { trashed: true }),
    ];
    const { fetchImpl, mutations } = fakeLinear(issues);
    const result = await archiveDoneLinear({
      apiKey: "test-key",
      dryRun: true,
      limit: 35,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.doneBefore).toBe(3);
    expect(result.byTeam).toEqual([
      { teamKey: "ADE", teamName: "ADE team", done: 1 },
      { teamKey: "MUD", teamName: "MUD team", done: 2 },
    ]);
    expect(result.wouldArchive).toEqual(["MUD-1", "MUD-2", "ADE-1"]);
    expect(result.archivedCount).toBe(0);
    expect(result.doneRemaining).toBe(3);
    expect(result.archivedDoneTotal).toBe(1);
    expect(mutations).toEqual([]);
  });

  it("archives Done only, verifies the recount, and is idempotent", async () => {
    const issues = [done("MUD-1"), done("ADE-1"), done("MUD-2", { stateName: "In Progress", stateType: "started" })];
    const { fetchImpl } = fakeLinear(issues);
    const first = await archiveDoneLinear({
      apiKey: "test-key",
      dryRun: false,
      limit: 35,
      fetchImpl,
      sleep: noSleep,
    });
    expect(first.archived).toEqual(["MUD-1", "ADE-1"]);
    expect(first.archivedSamples[0]).toEqual({
      identifier: "MUD-1",
      archivedAt: "2026-12-15T10:00:00.000Z",
    });
    expect(first.doneRemaining).toBe(0);
    expect(first.archivedDoneTotal).toBe(2);
    expect(first.hasMore).toBe(false);
    expect(first.failures).toEqual([]);

    const second = await archiveDoneLinear({
      apiKey: "test-key",
      dryRun: false,
      limit: 35,
      fetchImpl,
      sleep: noSleep,
    });
    expect(second.doneBefore).toBe(0);
    expect(second.archivedCount).toBe(0);
    expect(second.doneRemaining).toBe(0);
    expect(second.archivedDoneTotal).toBe(2);
  });

  it("reports partial failures exactly and archives the rest", async () => {
    const issues = [
      done("MUD-1"),
      done("MUD-2", { failArchive: "Permission denied" }),
      done("MUD-3"),
    ];
    const { fetchImpl } = fakeLinear(issues);
    const result = await archiveDoneLinear({
      apiKey: "test-key",
      dryRun: false,
      limit: 35,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.archived).toEqual(["MUD-1", "MUD-3"]);
    expect(result.failures).toEqual([{ identifier: "MUD-2", error: "Permission denied" }]);
    expect(result.doneRemaining).toBe(1);
    expect(result.archivedDoneTotal).toBe(2);
  });

  it("skips a Done parent with an open sub-issue instead of sweeping it", async () => {
    const issues = [
      done("MUD-1", {
        children: [{ identifier: "MUD-2", archivedAt: null, stateType: "started" }],
      }),
      done("MUD-3", {
        children: [{ identifier: "MUD-4", archivedAt: null, stateType: "completed" }],
      }),
    ];
    const { fetchImpl, mutations } = fakeLinear(issues);
    const result = await archiveDoneLinear({
      apiKey: "test-key",
      dryRun: false,
      limit: 35,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.skipped).toEqual([
      { identifier: "MUD-1", reason: "has unarchived open sub-issue(s): MUD-2" },
    ]);
    expect(result.archived).toEqual(["MUD-3"]);
    expect(mutations).toEqual(["id-MUD-3"]);
    expect(result.doneRemaining).toBe(1);
    expect(result.hasMore).toBe(false);
  });

  it("respects the per-call limit so callers can loop", async () => {
    const issues = [done("MUD-1"), done("MUD-2"), done("MUD-3")];
    const { fetchImpl } = fakeLinear(issues);
    const result = await archiveDoneLinear({
      apiKey: "test-key",
      dryRun: false,
      limit: 2,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.archivedCount).toBe(2);
    expect(result.doneRemaining).toBe(1);
    expect(result.hasMore).toBe(true);
  });

  it("board post carries the counts, failures and reversibility note", () => {
    const post = archiveSweepBoardPost(
      {
        dryRun: false,
        doneBefore: 3,
        byTeam: [{ teamKey: "MUD", teamName: "Mudkips", done: 3 }],
        wouldArchive: [],
        archived: ["MUD-1", "MUD-3"],
        archivedCount: 2,
        archivedSamples: [],
        skipped: [],
        failures: [{ identifier: "MUD-2", error: "Permission denied" }],
        doneRemaining: 1,
        archivedDoneTotal: 2,
        hasMore: true,
      },
      "muse",
    );
    expect(post.title).toContain("2 Done archived, 1 remaining");
    expect(post.body).toContain("MUD-2: Permission denied");
    expect(post.body).toContain("nothing was deleted or cancelled");
  });
});
