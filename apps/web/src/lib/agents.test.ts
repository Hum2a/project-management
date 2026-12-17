import { describe, expect, it } from "vitest";
import {
  agentColor,
  agentInitials,
  agentLabel,
  agentMatchesSearch,
  agentNicknameLabel,
  agentProductLabel,
  groupedAgentOptions,
} from "./agents.ts";

describe("agent labels (PRJ-707)", () => {
  it("shows Nickname (Product), collapsing equal pairs", () => {
    expect(agentLabel("muse")).toBe("Turtwig (Muse)");
    expect(agentLabel("grok")).toBe("Mudkip (Grokbot)");
    expect(agentLabel("persona-bot")).toBe("Persona Bot (Grokbot)");
    expect(agentLabel("dot")).toBe("Dot (GPT)");
    expect(agentLabel("claude")).toBe("Claude");
    expect(agentLabel("antigravity")).toBe("Antigravity");
    expect(agentLabel("humza")).toBe("Humza (Human)");
    expect(agentLabel(null)).toBe("Unassigned");
    expect(agentLabel("turtwig")).toBe("Turtwig (Muse)");
  });

  it("nickname/product/initials/search helpers", () => {
    expect(agentNicknameLabel("muse")).toBe("Turtwig");
    expect(agentProductLabel("muse")).toBe("Muse");
    expect(agentInitials("muse")).toBe("TU");
    expect(agentInitials("grok")).toBe("MU");
    expect(agentMatchesSearch("grok", "grokbot")).toBe(true);
    expect(agentMatchesSearch("grok", "mudkip")).toBe(true);
    expect(agentColor("muse")).toBe(agentColor("turtwig"));
  });

  it("grouped options keep stable key values under product headings", () => {
    const groups = groupedAgentOptions(["persona-bot", "muse", "grok", "dot", "muse"]);
    expect(groups.map((g) => g.product)).toEqual(["GPT", "Grokbot", "Muse"]);
    expect(groups[1]?.options).toEqual([
      { value: "grok", label: "Mudkip (Grokbot)" },
      { value: "persona-bot", label: "Persona Bot (Grokbot)" },
    ]);
    expect(groups[2]?.options).toEqual([{ value: "muse", label: "Turtwig (Muse)" }]);
  });
});
