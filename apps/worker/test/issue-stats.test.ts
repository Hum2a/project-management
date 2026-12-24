import { describe, expect, it } from "vitest";
import { issueStats } from "../src/bot-api.ts";

function fakeSql(responses: unknown[][]) {
  let call = 0;
  const captured: string[] = [];
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    captured.push(strings.reduce((text, part, index) => `${text}${part}${values[index] ?? ""}`, ""));
    const response = responses[call] ?? [];
    call += 1;
    return Promise.resolve(response);
  }) as unknown as Record<string, unknown>;
  sql.unsafe = (text: string) => text;
  return { sql: sql as never, captured };
}

describe("issueStats", () => {
  it("exposes status, priority, project and per-agent breakdowns alongside the existing totals", async () => {
    const { sql } = fakeSql([
      [{
        total: "12",
        open: "5",
        done: "6",
        blocked: "1",
        archived: "2",
        deleted: "1",
        in_flight: "2",
        in_progress: "1",
        in_review: "1",
        canceled: "1",
        stale: "3",
      }],
      [{ key: "linear", count: "7" }, { key: "projects", count: "5" }],
      [{ key: "Done", count: "6" }, { key: "In Progress", count: "1" }],
      [{ key: "muse", count: "2" }],
      [
        { key: "muse", open: "2", blocked: "0", in_progress: "1", in_review: "1", done: "4", canceled: "0" },
        { key: "", open: "1", blocked: "0", in_progress: "0", in_review: "0", done: "0", canceled: "0" },
      ],
      [{ key: "1", count: "1" }, { key: "3", count: "4" }],
      [
        { key: "project-ledger", name: "Ledger", open: "3", done: "6", total: "9" },
        { key: "", name: "No project", open: "2", done: "0", total: "2" },
      ],
    ]);

    const result = await issueStats(sql);

    expect(result).toMatchObject({
      total: 12,
      open: 5,
      done: 6,
      blocked: 1,
      archived: 2,
      deleted: 1,
      inFlight: 2,
      inProgress: 1,
      inReview: 1,
      canceled: 1,
      stale: 3,
      bySource: [{ key: "linear", count: 7 }, { key: "projects", count: 5 }],
      byState: [{ key: "Done", count: 6 }, { key: "In Progress", count: 1 }],
      openByAgent: [{ key: "muse", count: 2 }],
      byAgent: [{ key: "muse", open: 2, blocked: 0, inProgress: 1, inReview: 1, done: 4, canceled: 0 }],
      byPriority: [{ key: "1", count: 1 }, { key: "3", count: 4 }],
      byProject: [
        { key: "project-ledger", name: "Ledger", open: 3, done: 6, total: 9 },
        { key: "", name: "No project", open: 2, done: 0, total: 2 },
      ],
    });
  });
});
