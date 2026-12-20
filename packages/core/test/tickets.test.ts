import { describe, expect, it } from "vitest";
import { buildBlockersReport, type BlockerIssueInput } from "../src/blockers.ts";
import {
  parseTicketBulk,
  parseTicketComment,
  parseTicketCreate,
  parseTicketImport,
  parseTicketKey,
  parseTicketListQuery,
  parseTicketPatch,
  parseTicketRef,
  linearImportDraft,
  linearProjectExcluded,
  pendingImportDraft,
  repoFromInput,
  ticketMentions,
  ticketRepoExcluded,
} from "../src/tickets.ts";

describe("ticket create validation", () => {
  it("requires a title and type and defaults the agent to the token agent", () => {
    const parsed = parseTicketCreate({ type: "task", title: "Ship it" }, "muse");
    expect(parsed).toMatchObject({
      ok: true,
      value: { title: "Ship it", agent: "muse", creatorAgent: "muse", status: "todo", priority: 0 },
    });
  });

  it("creates for any agent label while the creator stays the token agent", () => {
    const parsed = parseTicketCreate(
      { type: "bug", title: "For dot", agent: "agent:dot", creatorAgent: "grok", priority: "high", status: "in progress" },
      "turtwig",
    );
    expect(parsed).toMatchObject({
      ok: true,
      value: { agent: "dot", creatorAgent: "muse", priority: 2, status: "in_progress" },
    });
  });

  it("rejects unknown agents, bad status, bad priority, and long titles", () => {
    expect(parseTicketCreate({ type: "task", title: "x", agent: "not-a-bot" }, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketCreate({ type: "task", title: "x", status: "doing" }, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketCreate({ type: "task", title: "x", priority: 9 }, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketCreate({ type: "task", title: "x".repeat(201) }, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketCreate({}, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketCreate({ type: "task", title: "x" }, "not-a-bot")).toMatchObject({ ok: false, status: 401 });
  });

  it("accepts every agent from the brief", () => {
    for (const agent of ["grok", "muse", "dot", "claude", "antigravity", "masterb8er", "bgr8m8", "adens-bot", "slopbot", "lifesmart-junior", "persona-bot", "tepig", "humza"]) {
      expect(parseTicketCreate({ type: "task", title: "x", agent }, "muse"), agent).toMatchObject({ ok: true, value: { agent } });
    }
  });

  it("parses repo urls and excludes protected repos", () => {
    expect(repoFromInput("https://github.com/Hum2a/playground")).toBe("Hum2a/playground");
    expect(repoFromInput("https://github.com/Hum2a/playground/issues/12")).toBe("Hum2a/playground");
    expect(repoFromInput("Hum2a/playground")).toBe("Hum2a/playground");
    expect(parseTicketCreate({ type: "task", title: "x", repo: "https://github.com/Hum2a/26" }, "muse")).toMatchObject({ ok: false, status: 400 });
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
    expect(parseTicketRef("linear:mud-12")).toEqual({ kind: "linear", identifier: "MUD-12", display: true });
    expect(parseTicketRef("linear:lifesmart:ENG-15")).toEqual({ kind: "linear", identifier: "ENG-15", workspace: "lifesmart" });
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
    expect(parseTicketPatch({ agent: null }, "muse")).toMatchObject({ ok: true, value: { agent: null } });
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

describe("linear import mapping", () => {
  it("maps state, priority, agent and labels onto ticket fields", () => {
    expect(linearImportDraft({
      title: "Ship it",
      body: "body",
      stateName: "In Review",
      stateType: "started",
      priority: 1,
      labels: ["agent:dot", "bug", "blocked:waiting", "type:feature"],
      agentKey: null,
    })).toMatchObject({ agent: "dot", status: "in_review", priority: 1, blocked: true, labels: ["bug"] });
    expect(linearImportDraft({
      title: "Done thing", body: null, stateName: "Done", stateType: "completed",
      priority: 9, labels: [], agentKey: "turtwig",
    })).toMatchObject({ agent: "muse", status: "done", priority: 0, blocked: false, labels: [] });
    expect(linearImportDraft({
      title: "Nope", body: null, stateName: "Canceled", stateType: "canceled",
      priority: null, labels: ["agent:not-a-bot"], agentKey: null,
    })).toMatchObject({ agent: null, status: "cancelled", priority: 0 });
    expect(linearImportDraft({
      title: "Later", body: null, stateName: "Backlog", stateType: "backlog",
      priority: 4, labels: ["ui", "UI", "x".repeat(41)], agentKey: "grok",
    })).toMatchObject({ agent: "grok", status: "backlog", priority: 4, labels: ["ui"] });
  });

  it("excludes Hum2a/26 and Buzzer projects", () => {
    expect(linearProjectExcluded("Buzzer")).toBe(true);
    expect(linearProjectExcluded("buzzer-party")).toBe(true);
    expect(linearProjectExcluded("26")).toBe(true);
    expect(linearProjectExcluded(null, "hum2a-26")).toBe(true);
    expect(linearProjectExcluded("postmark-valley")).toBe(false);
    expect(linearProjectExcluded(null, null)).toBe(false);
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

describe("ticket essentials validation", () => {
  it("parses labels, due date, estimate, relations, links and watchers on create", () => {
    const parsed = parseTicketCreate({
      type: "feature",
      title: "Full ticket",
      labels: ["bug", "UI", "bug"],
      dueDate: "2026-12-20",
      estimate: 3,
      parent: "PRJ-1",
      related: ["MUD-12"],
      duplicateOf: "PRJ-2",
      links: ["https://github.com/Hum2a/project-management/pull/170", { url: "https://example.com/doc", title: "Doc" }],
      watchers: ["dot", "turtwig"],
    }, "muse");
    expect(parsed).toMatchObject({
      ok: true,
      value: {
        labels: ["bug", "UI"],
        dueDate: "2026-12-20",
        estimate: 3,
        parent: "PRJ-1",
        related: ["MUD-12"],
        duplicateOf: "PRJ-2",
        watchers: ["dot", "muse"],
      },
    });
    if (parsed.ok) expect(parsed.value.links).toHaveLength(2);
  });

  it("rejects reserved labels, impossible dates, bad estimates and non-http links", () => {
    expect(parseTicketCreate({ type: "task", title: "x", labels: ["agent:dot"] }, "muse")).toMatchObject({ ok: false });
    expect(parseTicketCreate({ type: "task", title: "x", labels: ["blocked"] }, "muse")).toMatchObject({ ok: false });
    expect(parseTicketCreate({ type: "task", title: "x", dueDate: "2026-02-30" }, "muse")).toMatchObject({ ok: false });
    expect(parseTicketCreate({ type: "task", title: "x", dueDate: "tomorrow" }, "muse")).toMatchObject({ ok: false });
    expect(parseTicketCreate({ type: "task", title: "x", estimate: -1 }, "muse")).toMatchObject({ ok: false });
    expect(parseTicketCreate({ type: "task", title: "x", estimate: 1.5 }, "muse")).toMatchObject({ ok: false });
    expect(parseTicketCreate({ type: "task", title: "x", links: ["javascript:alert(1)"] }, "muse")).toMatchObject({ ok: false });
    expect(parseTicketCreate({ type: "task", title: "x", watchers: ["nobody"] }, "muse")).toMatchObject({ ok: false });
  });

  it("patches clear nullable fields and toggle archive", () => {
    expect(parseTicketPatch({ dueDate: null, parent: null, duplicateOf: null, estimate: null, archived: true }, "muse"))
      .toMatchObject({ ok: true, value: { dueDate: null, parent: null, duplicateOf: null, estimate: null, archived: true } });
    expect(parseTicketPatch({ archived: "yes" }, "muse")).toMatchObject({ ok: false });
    expect(parseTicketPatch({ labels: [] }, "muse")).toMatchObject({ ok: true, value: { labels: [] } });
  });

  it("parses search, label, sort and visibility list filters", () => {
    expect(parseTicketListQuery({ q: "bike", label: "bug", sort: "due", archived: "only", overdue: "1" }))
      .toMatchObject({ ok: true, value: { q: "bike", label: "bug", sort: "due", order: "asc", archived: "only", overdue: true, deleted: "hide" } });
    expect(parseTicketListQuery({ sort: "random" })).toMatchObject({ ok: false });
    expect(parseTicketListQuery({ archived: "sometimes" })).toMatchObject({ ok: false });
    expect(parseTicketListQuery({ limit: "500" }, 1000)).toMatchObject({ ok: true, value: { limit: 500 } });
    expect(parseTicketListQuery({ limit: "500" })).toMatchObject({ ok: true, value: { limit: 200 } });
  });

  it("bulk allows shared fields only and import reports per-item errors", () => {
    expect(parseTicketBulk({ keys: ["PRJ-1", "prj-2"], patch: { status: "done", labels: ["bug"] } }, "muse"))
      .toMatchObject({ ok: true, value: { keys: ["PRJ-1", "PRJ-2"] } });
    expect(parseTicketBulk({ keys: ["PRJ-1"], patch: { title: "same" } }, "muse")).toMatchObject({ ok: false });
    expect(parseTicketBulk({ keys: ["MUD-1"], patch: { status: "done" } }, "muse")).toMatchObject({ ok: false });
    expect(parseTicketBulk({ keys: ["PRJ-1"], addLabels: ["bug"], removeLabels: ["stale"] }, "muse"))
      .toMatchObject({ ok: true, value: { patch: {}, addLabels: ["bug"], removeLabels: ["stale"] } });
    expect(parseTicketBulk({ keys: ["PRJ-1"], patch: { labels: ["bug"] }, addLabels: ["ui"] }, "muse"))
      .toMatchObject({ ok: false });
    expect(parseTicketBulk({ keys: ["PRJ-1"] }, "muse")).toMatchObject({ ok: false });
    const imported = parseTicketImport({ tickets: [{ type: "task", title: "One" }, { title: "No type" }] }, "muse");
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.value.drafts[0]).toMatchObject({ title: "One" });
      expect(imported.value.drafts[1]).toMatchObject({ error: expect.any(String) });
    }
  });

  it("finds agent mentions and carries plain GitHub labels through import", () => {
    expect(ticketMentions("hey @dot and @turtwig, not @nobody or email@example.com"))
      .toEqual(["dot", "muse"]);
    expect(pendingImportDraft({
      title: "Overflow",
      body: null,
      state: "open",
      labels: ["linear-pending", "agent:dot", "bug", "help wanted"],
      agentKey: null,
    })).toMatchObject({ agent: "dot", labels: ["bug", "help wanted"] });
  });
});
