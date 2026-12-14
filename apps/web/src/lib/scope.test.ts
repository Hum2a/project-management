import { describe, expect, it } from "vitest";
import { shellAgentChange, shellAgentValue, writeAgent } from "./scope";

describe("shell agent menu", () => {
  it("keeps a dialog agent out of the header menu when it is not an issue agent", () => {
    expect(shellAgentValue("muse", ["grok", "dot"])).toBe("all");
    expect(shellAgentValue("grok", ["grok", "dot"])).toBe("grok");
    expect(shellAgentValue(null, ["grok"])).toBe("all");
  });

  it("does not clear a dialog agent when the header menu resets an unknown value", () => {
    expect(shellAgentChange("muse", ["grok", "dot"], "")).toBeNull();
    expect(shellAgentChange("muse", ["grok", "dot"], "all")).toBeNull();
    const params = new URLSearchParams("agent=muse&with=grok");
    const next = shellAgentChange(params.get("agent"), ["grok"], "grok");
    expect(next).toBe("grok");
    expect(writeAgent(params, next ?? "").get("agent")).toBe("grok");
    expect(writeAgent(params, next ?? "").get("with")).toBe("grok");
  });
});
