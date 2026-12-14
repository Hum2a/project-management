import { hmacSha256Hex } from "@pm/core";
import pg from "pg";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";
import { scheduledShouldSync } from "../src/sync.ts";

const databaseUrl = process.env.DATABASE_URL ?? "";
const enabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");

async function call(path: string, init: RequestInit = {}, env: Record<string, string> = {}) {
  const request = new Request(`http://pm.test${path}`, init);
  return worker.fetch(request, { DATABASE_URL: databaseUrl, ADMIN_TOKEN: "test-admin", LINEAR_WEBHOOK_SECRET: "whsec", ...env, ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } } as never, {} as ExecutionContext);
}

describe("ticket deep links and sync retry", () => {
  it("serves the app shell for a GitHub ticket path without redirecting", async () => {
    const response = await call("/issues/github%3AHum2a%2Fpostmark-valley%23180");
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(await response.text()).toBe("asset");
  });

  it("rejects a blocker agent filter that is not a key", async () => {
    const response = await call("/api/blockers?agent=bad%20key");
    expect(response.status).toBe(400);
    const body = await response.json() as { error: string };
    expect(body.error).toBe("invalid agent");
  });

  it("retries a finished cursor while a source error is stored", () => {
    expect(scheduledShouldSync("done", true, false)).toBe(true);
    expect(scheduledShouldSync("done", false, false)).toBe(false);
    expect(scheduledShouldSync("issues", false, false)).toBe(true);
    expect(scheduledShouldSync("done", false, true)).toBe(true);
  });
});

describe.skipIf(!enabled)("worker API against Postgres", () => {
  it("returns read shapes, 404s, rejects a bad webhook, and requires admin for sync", async () => {
    const overview = await call("/api/overview");
    expect(overview.status).toBe(200);
    const overviewBody = await overview.json() as { totals: { created: number }; timeZone: string };
    expect(overviewBody.timeZone).toBe("Europe/London");
    expect(overviewBody.totals.created).toBeGreaterThan(0);
    expect(overview.headers.get("etag")).toBeTruthy();
    expect(overview.headers.get("x-content-type-options")).toBe("nosniff");
    expect(overview.headers.get("cache-control")).toContain("private");

    const again = await call("/api/overview", { headers: { "if-none-match": overview.headers.get("etag") ?? "" } });
    expect(again.status).toBe(304);

    const missing = await call("/api/issues/does-not-exist");
    expect(missing.status).toBe(404);

    const issue = await call("/api/issues/LAB-1");
    expect(issue.status).toBe(200);
    const issueBody = await issue.json() as { identifier: string };
    expect(issueBody.identifier).toBe("LAB-1");

    for (const path of ["/api/agents", "/api/agents/grok", "/api/projects", "/api/flow", "/api/activity", "/api/issues", "/api/quality", "/api/sync", "/api/meta", "/api/patterns"]) {
      const response = await call(path);
      expect(response.status, path).toBe(200);
    }

    const denied = await call("/api/sync", { method: "POST", body: "{}" });
    expect(denied.status).toBe(401);
    const allowed = await call("/api/sync", { method: "POST", headers: { authorization: "Bearer test-admin" }, body: "{}" });
    expect(allowed.status).toBe(502);

    const raw = JSON.stringify({
      type: "Issue",
      action: "update",
      webhookTimestamp: Date.now(),
      webhookId: "wh-test",
      createdAt: new Date().toISOString(),
      data: { id: "sample:issue:1", title: "Sketch the archive schema", identifier: "LAB-1", updatedAt: new Date().toISOString() },
    });
    const bad = await call("/api/linear/webhook", { method: "POST", body: raw, headers: { "linear-signature": "00", "content-type": "application/json" } });
    expect(bad.status).toBe(401);

    const signature = await hmacSha256Hex("whsec", raw);
    const ok = await call("/api/linear/webhook", {
      method: "POST",
      body: raw,
      headers: { "linear-signature": signature, "linear-delivery": "delivery-test-1", "content-type": "application/json" },
    });
    expect(ok.status).toBe(200);
    const duplicate = await call("/api/linear/webhook", {
      method: "POST",
      body: raw,
      headers: { "linear-signature": signature, "linear-delivery": "delivery-test-1", "content-type": "application/json" },
    });
    const duplicateBody = await duplicate.json() as { duplicate?: boolean };
    expect(duplicate.status).toBe(200);
    expect(duplicateBody.duplicate).toBe(true);

    const limited = await call("/api/linear/webhook", { method: "POST", body: raw, headers: { "cf-connecting-ip": "203.0.113.9", "linear-signature": "00" } });
    expect([401, 429]).toContain(limited.status);
  });

  it("returns open blockers grouped by agent, including the seeded block and a fixture", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const reset = async () => {
      await client.query("DELETE FROM issue_relations WHERE id LIKE 'test:blockers:%' OR issue_id LIKE 'test:blockers:%'");
      await client.query("DELETE FROM issues WHERE id LIKE 'test:blockers:%'");
      await client.query("DELETE FROM projects WHERE id LIKE 'test:blockers:%'");
    };
    try {
      await reset();
      await client.query(
        `INSERT INTO projects (id, name, slug, raw) VALUES ('test:blockers:project', 'Blocker Fixture', 'blocker-fixture', '{}')`,
      );
      await client.query(
        `INSERT INTO issues (id, identifier, display_id, title, state_name, state_type, agent_key, project_id, url, blocked, kind)
         VALUES
           ('test:blockers:blocked', 'FIX-1', 'linear:FIX-1', 'Alias blocked', 'In Progress', 'started', 'mudkip', 'test:blockers:project', 'https://example.test/fix-1', true, 'issue'),
           ('test:blockers:blocker', 'FIX-2', 'github:Hum2a/kart-party#42', 'GitHub blocker', 'Todo', 'unstarted', 'persona-bot', 'test:blockers:project', 'https://example.test/fix-2', false, 'issue'),
           ('test:blockers:done', 'FIX-3', 'linear:FIX-3', 'Finished blocked', 'Done', 'completed', 'grok', 'test:blockers:project', 'https://example.test/fix-3', true, 'issue'),
           ('test:blockers:pr', 'FIX-4', 'github:Hum2a/kart-party#99', 'Pull request', 'In Progress', 'started', 'grok', 'test:blockers:project', 'https://example.test/fix-4', true, 'pull_request'),
           ('test:blockers:none', 'FIX-5', 'linear:FIX-5', 'No agent label', 'Backlog', 'backlog', NULL, NULL, 'https://example.test/fix-5', true, 'issue')`,
      );
      await client.query(
        `INSERT INTO issue_relations (id, issue_id, related_issue_id, type, direction) VALUES
           ('test:blockers:rel-in', 'test:blockers:blocked', 'test:blockers:blocker', 'blocks', 'incoming'),
           ('test:blockers:rel-out', 'test:blockers:blocker', 'test:blockers:blocked', 'blocks', 'outgoing')`,
      );

      const grokResponse = await call("/api/blockers?agent=mudkip");
      expect(grokResponse.status).toBe(200);
      expect(grokResponse.headers.get("cache-control")).toContain("private");
      expect(grokResponse.headers.get("etag")).toBeTruthy();
      const grokBody = await grokResponse.json() as {
        generatedAt: string;
        filters: { agent: string | null };
        totals: { blocked: number; blocking: number };
        agents: { agent: string; blocked: number; blocking: number; blockedTickets: { identifier: string; blockedBy: { identifier: string; agent: string | null }[] }[] }[];
        unassigned: { blocked: number };
      };
      expect(grokBody.filters.agent).toBe("grok");
      expect(Number.isNaN(Date.parse(grokBody.generatedAt))).toBe(false);
      expect(grokBody.agents.map((group) => group.agent)).toEqual(["grok"]);
      expect(grokBody.totals).toEqual({ blocked: 1, blocking: 0 });
      expect(grokBody.unassigned.blocked).toBe(0);
      const alias = grokBody.agents[0]?.blockedTickets.find((ticket) => ticket.identifier === "linear:FIX-1");
      expect(alias?.blockedBy).toEqual([
        expect.objectContaining({ identifier: "github:Hum2a/kart-party#42", agent: "persona-bot" }),
      ]);
      expect(JSON.stringify(grokBody)).not.toContain("linear:FIX-3");
      expect(JSON.stringify(grokBody)).not.toContain("kart-party#99");

      const blockerResponse = await call("/api/blockers?agent=persona-bot");
      const blockerBody = await blockerResponse.json() as {
        agents: { blockingTickets: { identifier: string; blocks: { identifier: string; agent: string | null }[] }[] }[];
      };
      expect(blockerBody.agents[0]?.blockingTickets[0]).toMatchObject({
        identifier: "github:Hum2a/kart-party#42",
        blocks: [expect.objectContaining({ identifier: "linear:FIX-1", agent: "grok" })],
      });

      const unassignedResponse = await call("/api/blockers?agent=unassigned");
      const unassignedBody = await unassignedResponse.json() as {
        agents: unknown[];
        unassigned: { blockedTickets: { identifier: string; blockedBy: unknown[] }[] };
      };
      expect(unassignedBody.agents).toEqual([]);
      expect(unassignedBody.unassigned.blockedTickets.some((ticket) => ticket.identifier === "linear:FIX-5" && ticket.blockedBy.length === 0)).toBe(true);

      const projectResponse = await call("/api/blockers?project=Blocker%20Fixture");
      const projectBody = await projectResponse.json() as { totals: { blocked: number }; projects: { name: string | null; blocked: number }[] };
      expect(projectBody.projects.some((project) => project.name === "Blocker Fixture" && project.blocked >= 1)).toBe(true);
      expect(JSON.stringify(projectBody)).not.toContain("linear:LAB-4");

      const missed = await call("/api/blockers?project=does-not-exist");
      const missedBody = await missed.json() as { totals: { blocked: number; blocking: number }; agents: unknown[] };
      expect(missed.status).toBe(200);
      expect(missedBody.totals).toEqual({ blocked: 0, blocking: 0 });
      expect(missedBody.agents).toEqual([]);

      const dotResponse = await call("/api/blockers?agent=dot");
      const dotBody = await dotResponse.json() as {
        generatedAt: string;
        agents: { blockedTickets: { identifier: string; blockedBy: { identifier: string; agent: string | null }[] }[] }[];
      };
      const seeded = dotBody.agents[0]?.blockedTickets.find((ticket) => ticket.identifier === "linear:LAB-4");
      expect(seeded?.blockedBy).toEqual([
        expect.objectContaining({ identifier: "linear:LAB-2", agent: "muse" }),
      ]);
      const etag = dotResponse.headers.get("etag");
      expect(etag).toBeTruthy();
      const cached = await call("/api/blockers?agent=dot", { headers: { "if-none-match": etag ?? "" } });
      expect(cached.status).toBe(304);
    } finally {
      await reset();
      await client.end();
    }
  });
});
