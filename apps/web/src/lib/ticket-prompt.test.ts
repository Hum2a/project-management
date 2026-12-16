import { describe, expect, it } from "vitest";
import { ticketAgentPrompt } from "./ticket-prompt";

describe("ticketAgentPrompt", () => {
  it("includes key, title, body and links as plain text", () => {
    const text = ticketAgentPrompt({
      key: "PRJ-620", title: "Quick actions", body: "- [ ] One click", agent: "muse",
      status: "todo", priority: 3, url: "https://projects.humza.website/issues/PRJ-620",
      links: ["https://github.com/Hum2a/project-management/pull/1"],
    });
    expect(text).toContain("PRJ-620: Quick actions");
    expect(text).toContain("- [ ] One click");
    expect(text).toContain("Priority: Medium");
    expect(text).toContain("pull/1");
  });
  it("handles an empty body without inventing scope", () => {
    const text = ticketAgentPrompt({
      key: "PRJ-1", title: null, body: "  ", agent: null, status: null, priority: 0,
      url: "https://projects.humza.website/issues/PRJ-1", links: [],
    });
    expect(text).toContain("ask before guessing");
    expect(text).not.toContain("## Links");
  });
});
