import { describe, expect, it } from "vitest";
import { csvCell, issuesToCsv } from "../src/csv.ts";

describe("csv export", () => {
  it("escapes commas, quotes and newlines", () => {
    expect(csvCell('a,b"c\nd')).toBe('"a,b""c\nd"');
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell(null)).toBe("");
    expect(csvCell(3)).toBe("3");
  });

  it("writes the full column set", () => {
    const csv = issuesToCsv([
      {
        identifier: "MUD-1",
        title: 'Fix "thing", properly',
        stateName: "Done",
        agentKey: "muse",
        projectName: "Postmark Valley",
        milestoneName: "v1",
        priority: 2,
        estimate: 3,
        createdAt: "2026-12-01T00:00:00Z",
        pickedUpAt: "2026-12-02T00:00:00Z",
        completedAt: "2026-12-03T00:00:00Z",
        archivedAt: null,
        url: "https://linear.app/x/issue/MUD-1",
      },
    ]);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe(
      "identifier,title,state,agent,project,milestone,priority,estimate,created,picked_up,completed,archived,url",
    );
    expect(lines[1]).toContain('"Fix ""thing"", properly"');
    expect(lines[1]).toContain("Postmark Valley,v1,2,3");
  });
});
