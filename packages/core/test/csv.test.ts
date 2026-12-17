import { describe, expect, it } from "vitest";
import { csvCell, issuesToCsv, type IssueCsvRow } from "../src/csv.ts";

describe("csv", () => {
  it("quotes commas, quotes, and newlines", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('say "hi", now')).toBe('"say ""hi"", now"');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe("");
  });

  it("writes the issue columns in order", () => {
    const row: IssueCsvRow = {
      identifier: "MUD-1",
      title: "Retry, please",
      type: "task",
      state: "In Progress",
      agent: "muse",
      project: "Herald",
      milestone: "Beta",
      priority: "High",
      estimate: "2",
      created: "2026-01-01T00:00:00.000Z",
      pickedUp: "",
      completed: "",
      archived: "",
      url: "https://linear.app/example",
    };
    const csv = issuesToCsv([row]);
    expect(csv.split("\n")[0]).toBe("identifier,title,state,agent,project,milestone,priority,estimate,created,picked up,completed,archived,URL,type");
    expect(csv).toContain('"Retry, please"');
    expect(csv).toContain("MUD-1");
  });
});
