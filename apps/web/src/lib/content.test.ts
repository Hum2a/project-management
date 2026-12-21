import { describe, expect, it } from "vitest";
import { BOARD_COLUMNS, contentListQuery, describeEvent, earlierStages, editBody, groupByColumn, isGated, splitList, stageTone, type ContentItem } from "./content";

const item = (over: Partial<ContentItem> = {}): ContentItem => ({
  id: "CNT-1", number: 1, slug: "duel", title: "Duel", type: "animation", typeLabel: "AI animation", stage: "production",
  resumeStage: null, nextStage: "edit", blocker: null, stageReason: null, summary: null, projectId: null, series: null, owner: null,
  assignees: [], priority: 0, dueAt: null, timezone: "Europe/London", language: "en", tags: ["a"], topics: [], franchises: [],
  characters: [], collaborators: [], rightsOrigin: "unknown", rightsStatus: "unknown", ipRisk: "unknown", ipFlags: [], licenceNotes: null,
  aiGenerated: null, parentId: null, metadata: {}, version: 3, contentVersion: 1, createdBy: "claude", createdAt: null, updatedAt: null, archivedAt: null, ...over,
});

describe("content view helpers", () => {
  it("builds board columns with one column for stuck work", () => {
    expect(BOARD_COLUMNS.at(-1)?.stages).toEqual(["blocked", "on_hold", "rejected", "cancelled"]);
    expect(BOARD_COLUMNS.some((c) => c.key === "archived")).toBe(false);
    const groups = groupByColumn([item(), item({ id: "CNT-2", stage: "blocked" })]);
    expect(groups.find((g) => g.key === "production")?.items).toHaveLength(1);
    expect(groups.find((g) => g.key === "stuck")?.items[0]?.id).toBe("CNT-2");
  });

  it("knows which stages need approval and how each stage reads", () => {
    expect(isGated("scheduled")).toBe(true);
    expect(isGated("published")).toBe(true);
    expect(isGated("approval")).toBe(false);
    expect(isGated(null)).toBe(false);
    expect(stageTone("blocked")).toBe("danger");
    expect(stageTone("published")).toBe("success");
  });

  it("offers earlier stages to send back to, newest first, including from a hold", () => {
    expect(earlierStages(item({ stage: "review" }))[0]).toBe("production");
    expect(earlierStages(item({ stage: "idea" }))).toEqual([]);
    expect(earlierStages(item({ stage: "on_hold", resumeStage: "brief" }))).toEqual(["idea"]);
  });

  it("builds list paths without empty filters", () => {
    expect(contentListQuery({ stage: "all", type: "all", q: " ", owner: "", archived: "hide" })).toBe("limit=200");
    expect(contentListQuery({ stage: "review", type: "reel", q: "duel", owner: "muse", archived: "only" }))
      .toBe("stage=review&type=reel&q=duel&owner=muse&archived=only&limit=200");
  });

  it("splits comma lists cleanly", () => {
    expect(splitList(" a, b ,,a\nc ")).toEqual(["a", "b", "c"]);
  });

  it("sends only changed fields, with the version the person saw", () => {
    expect(editBody(item(), { title: "Duel", tags: "a", rightsOrigin: "unknown" })).toBeNull();
    expect(editBody(item(), { title: "Duel 2", tags: "a, b", "meta.durationSeconds": "12", "meta.prompt": "" }))
      .toEqual({ title: "Duel 2", tags: ["a", "b"], metadata: { durationSeconds: 12 }, expectedVersion: 3 });
    expect(editBody(item({ metadata: { prompt: "x" } }), { "meta.prompt": "" })).toEqual({ metadata: {}, expectedVersion: 3 });
    expect(editBody(item(), { aiGenerated: "yes", summary: " " })).toEqual({ aiGenerated: true, expectedVersion: 3 });
  });

  it("describes history in plain words", () => {
    expect(describeEvent({ id: "1", actor: "claude", via: "ui", action: "stage", before: { stage: "idea" }, after: { stage: "brief" }, note: null, at: null }))
      .toBe("Moved from Idea to Brief");
    expect(describeEvent({ id: "2", actor: "muse", via: "mcp", action: "rule_blocked", before: null, after: null, note: null, at: null }))
      .toBe("Stopped by a system rule");
  });
});
