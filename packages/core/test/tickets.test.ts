import { describe, expect, it } from "vitest";
import { buildBlockersReport, type BlockerIssueInput } from "../src/blockers.ts";
import {
  parseTicketComment,
  parseTicketCreate,
  parseTicketKey,
  parseTicketListQuery,
  parseTicketPatch,
  parseTicketRef,
  pendingImportDraft,
  repoFromInput,
  ticketRepoExcluded,
} from "../src/tickets.ts";

describe("ticket create validation", () => {
  it("needs only a title and defaults the agent to the token agent", () => {
    const parsed = parseTicketCreate({ title: "Ship it" }, "muse");
    expect(parsed).toMatchObject({
      ok: true,
      value: { title: "Ship it", agent: "muse", creatorAgent: "muse", status: "todo", priority: 0 },
    });
  });

  it("creates for any agent label while the creator stays the token agent", () => {
    const parsed = parseTicketCreate(
      { title: "For dot", agent: "agent:dot", creatorAgent: "grok", priority: "high", status: "in progress" },
      "turtwig",
    );
    expect(parsed).toMatchObject({
      ok: true,
      value: { agent: "dot", creatorAgent: "muse", priority: 2, status: "in_progress" },
    });
  });

  it("rejects unknown agents, bad status, bad priority, and long titles", () => {
    expect(parseTicketCreate({ title: "x", agent: "not-a-bot" }, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketCreate({ title: "x", status: "doing" }, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketCreate({ title: "x", priority: 9 }, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketCreate({ title: "x".repeat(201) }, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketCreate({}, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketCreate({ title: "x" }, "not-a-bot")).toMatchObject({ ok: false, status: 401 });
  });

  it("accepts every agent from the brief", () => {
    for (const agent of ["grok", "muse", "dot", "claude", "antigravity", "masterb8er", "bgr8m8", "adens-bot", "slopbot", "lifesmart-junior", "persona-bot", "humza"]) {
      expect(parseTicketCreate({ title: "x", agent }, "muse"), agent).toMatchObject({ ok: true, value: { agent } });
    }
  });

  it("parses repo urls and excludes protected repos", () => {
    expect(repoFromInput("https://github.com/Hum2a/playground")).toBe("Hum2a/playground");
    expect(repoFromInput("https://github.com/Hum2a/playground/issues/12")).toBe("Hum2a/playground");
    expect(repoFromInput("Hum2a/playground")).toBe("Hum2a/playground");
    expect(parseTicketCreate({ title: "x", repo: "https://github.com/Hum2a/26" }, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(ticketRepoExcluded("Hum2a/26")).toBe(true);
    expect(ticketRepoExcluded("Hum2a/playground")).toBe(false);
  });
});

describe("ticket refs", () => {
  it("classifies native, linear, and github references", () => {
    expect(parseTicketKey("PRJ-12")).toBe(12);
    expect(parseTicketKey("projects:prj-3")).toBe(3);
    expect(parseTicketKey("MUD-12")).toBeNull();
    expect(parseTicketRef("PRJ-1")).toEqual({ kind: "native", number: 1 });
    expect(parseTicketRef("MUD-12")).toEqual({ kind: "linear", identifier: "MUD-12" });
    expect(parseTicketRef("linear:mud-12")).toEqual({ kind: "linear", identifier: "MUD-12" });
    expect(parseTicketRef("github:Hum2a/playground#12")).toEqual({ kind: "github", repo: "Hum2a/playground", number: 12 });
    expect(parseTicketRef("Hum2a/playground#12")).toEqual({ kind: "github", repo: "Hum2a/playground", number: 12 });
    expect(parseTicketRef("https://github.com/Hum2a/playground/issues/12")).toEqual({ kind: "github", repo: "Hum2a/playground", number: 12 });
    expect(parseTicketRef("not a ref!")).toBeNull();
  });
});

describe("ticket patch and comment validation", () => {
  it("parses partial patches and link replacement", () => {
    expect(parseTicketPatch({ status: "in-review", blockedBy: ["MUD-12", "PRJ-1"] }, "muse"))
      .toMatchObject({ ok: true, value: { status: "in_review", blockedBy: ["MUD-12", "PRJ-1"] } });
    expect(parseTicketPatch({ blockedBy: [] }, "muse")).toMatchObject({ ok: true, value: { blockedBy: [] } });
    expect(parseTicketPatch({}, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketPatch({ agent: "not-a-bot" }, "muse")).toMatchObject({ ok: false, status: 400 });
  });

  it("scopes comment authorship to the token agent", () => {
    expect(parseTicketComment({ body: "hi" }, "muse")).toMatchObject({ ok: true, value: { authorAgent: "muse" } });
    expect(parseTicketComment({ body: "hi", author: "grok" }, "muse")).toMatchObject({ ok: false, status: 403 });
    expect(parseTicketComment({ body: "" }, "muse")).toMatchObject({ ok: false, status: 400 });
  });

  it("parses list filters", () => {
    expect(parseTicketListQuery({ agent: "turtwig", status: "in progress", blocked: "1", project: "playground" }))
      .toMatchObject({ ok: true, value: { agent: "muse", status: "in_progress", blocked: true, project: "playground" } });
    expect(parseTicketListQuery({ agent: "not-a-bot" })).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketListQuery({ blocked: "yes" })).toMatchObject({ ok: false, status: 400 });
  });
});

describe("pending import mapping", () => {
  it("maps labels and state onto ticket fields", () => {
    expect(pendingImportDraft({
      title: "Overflow",
      body: "body",
      state: "open",
      labels: ["linear-pending", "agent:dot", "status:in-review", "priority:P1", "blocked"],
      agentKey: null,
    })).toMatchObject({ agent: "dot", status: "in_review", priority: 2, blocked: true });
    expect(pendingImportDraft({ title: "Done thing", body: null, state: "closed", labels: [], agentKey: "muse" }))
      .toMatchObject({ agent: "muse", status: "done", priority: 0, blocked: false });
  });
});

describe("blocker paths cross sources", () => {
  it("walks PRJ -> Linear -> GitHub to the root", () => {
    const issue = (partial: Partial<BlockerIssueInput> & Pick<BlockerIssueInput, "id" | "identifier">): BlockerIssueInput => ({
      title: partial.identifier,
      url: null,
      stateName: "Todo",
      stateType: "unstarted",
      projectId: null,
      projectName: null,
      agent: "muse",
      blocked: false,
      deleted: false,
      countsInStats: true,
      kind: "issue",
      ...partial,
    });
    const report = buildBlockersReport({
      issues: [
        issue({ id: "projects:PRJ-1", identifier: "PRJ-1", agent: "dot", blocked: true }),
        issue({ id: "linear-1", identifier: "linear:MUD-12", agent: "grok", blocked: true }),
        issue({ id: "github:Hum2a/playground#12", identifier: "github:Hum2a/playground#12", agent: "humza" }),
      ],
      edges: [
        { blockerId: "linear-1", blockedId: "projects:PRJ-1" },
        { blockerId: "github:Hum2a/playground#12", blockedId: "linear-1" },
      ],
      generatedAt: "2026-12-14T00:00:00.000Z",
      lastSyncAt: null,
      agent: null,
      project: null,
      projectIds: null,
    });
    expect(report.totals).toEqual({ blocked: 2, blocking: 2 });
    expect(report.paths.roots).toHaveLength(1);
    expect(report.paths.roots[0]?.ticket.identifier).toBe("github:Hum2a/playground#12");
    expect(report.paths.roots[0]?.unblocks).toBe(2);
    const waiting = report.paths.waiting.find((row) => row.ticket.identifier === "PRJ-1");
    expect(waiting?.paths[0]?.root).toBe("github:Hum2a/playground#12");
    expect(waiting?.paths[0]?.steps.map((step) => step.identifier)).toEqual(["linear:MUD-12", "github:Hum2a/playground#12"]);
  });
});
