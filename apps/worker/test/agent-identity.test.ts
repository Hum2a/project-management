import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";

async function call(path: string) {
  return worker.fetch(new Request(`http://pm.test${path}`), {
    DATABASE_URL: "",
    ADMIN_TOKEN: "admin",
    ASSETS: { fetch: async () => new Response("asset") },
  } as never);
}

describe("agent identity API (PRJ-707)", () => {
  it("serves the grouped product+nickname registry without a database", async () => {
    const res = await call("/api/agent-identities");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      identities: { key: string; product: string; nickname: string; displayName: string }[];
      products: string[];
      groups: { product: string; agents: { key: string }[] }[];
    };
    expect(body.identities).toContainEqual({
      key: "muse", product: "Muse", nickname: "Turtwig", displayName: "Turtwig (Muse)",
    });
    expect(body.identities).toContainEqual({
      key: "codex", product: "GPT", nickname: "Codex", displayName: "Codex (GPT)",
    });
    const grokbot = body.groups.find((group) => group.product === "Grokbot");
    expect(grokbot?.agents.map((agent) => agent.key)).toContain("persona-bot");
    expect(grokbot?.agents.map((agent) => agent.key)).toContain("grok");
    expect(body.products).toContain("Grokbot");
  });

  it("filters by product and search, 400 on unknown product", async () => {
    const gpt = (await (await call("/api/agent-identities?product=gpt")).json()) as {
      identities: { key: string }[];
    };
    expect(gpt.identities.map((identity) => identity.key).sort()).toEqual(["codex", "dot"]);

    const search = (await (await call("/api/agent-identities?q=turtwig")).json()) as {
      identities: { key: string }[];
    };
    expect(search.identities.map((identity) => identity.key)).toEqual(["muse"]);

    expect((await call("/api/agent-identities?product=nope")).status).toBe(400);
    expect((await call("/api/agents?product=nope")).status).toBe(400);
  });

  it("agent-keys stays back-compatible and gains identities/groups", async () => {
    const body = (await (await call("/api/agent-keys")).json()) as {
      agents: string[];
      aliases: Record<string, string>;
      identities: { key: string }[];
      groups: { product: string; agents: { key: string }[] }[];
    };
    expect(body.agents).toContain("muse");
    expect(body.agents).not.toContain("codex");
    expect(body.aliases.turtwig).toBe("muse");
    expect(body.identities.map((identity) => identity.key)).toEqual(body.agents);
    expect(body.groups.length).toBeGreaterThan(3);
  });

  it("guide and llms mention the identity registry", async () => {
    const guide = await (await call("/api/agent-guide")).text();
    expect(guide).toContain("Product + nickname identity (PRJ-707)");
    expect(guide).toContain("/api/agent-identities");
    const llms = await (await call("/llms.txt")).text();
    expect(llms).toContain("GET /api/agent-identities");
    expect(llms).toContain("Turtwig (Muse)");
  });
});
