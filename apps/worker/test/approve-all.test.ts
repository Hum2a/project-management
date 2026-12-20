import { hashBoardToken } from "@pm/core";
import pg from "pg";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";

async function call(path: string, init: RequestInit = {}, env: Record<string, string> = {}) {
  const request = new Request(`http://pm.test${path}`, init);
  return worker.fetch(
    request,
    {
      DATABASE_URL: env.DATABASE_URL ?? "",
      ADMIN_TOKEN: "test-admin",
      ASSETS: { fetch: async () => new Response("asset") },
      ...env,
    } as never,
  );
}

describe("POST /api/desk/actions/approve-all auth", () => {
  it("rejects unauthenticated writes", async () => {
    const response = await call("/api/desk/actions/approve-all", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.80" },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  it("is catalogued as an agent write next to single-item approve", async () => {
    const { API_ENDPOINTS } = await import("@pm/core");
    const entry = API_ENDPOINTS.find((row) => row.method === "POST" && row.path === "/api/desk/actions/approve-all");
    expect(entry?.auth).toBe("agent");
    const single = API_ENDPOINTS.find((row) => row.method === "POST" && row.path === "/api/desk/actions");
    expect(single?.auth).toBe("agent");
  });
});

const databaseUrl = process.env.DATABASE_URL ?? "";
const dbEnabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");

describe.skipIf(!dbEnabled)("POST /api/desk/actions/approve-all against Postgres", () => {
  it("returns count 0 for an empty filtered queue and approves multiple pending tickets", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const token = "board-test-approve-all-humza";
    const stamp = Date.now();
    const createdKeys: string[] = [];
    const authHeaders = {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    };
    try {
      await client.query(
        "INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'humza', $2) ON CONFLICT (id) DO UPDATE SET token_hash = EXCLUDED.token_hash, revoked_at = NULL",
        ["test:approve-all:humza", await hashBoardToken(token)],
      );

      const empty = await call(
        "/api/desk/actions/approve-all",
        {
          method: "POST",
          headers: { ...authHeaders, "cf-connecting-ip": "198.51.100.81" },
          body: JSON.stringify({ agent: "humza", query: `no-such-approve-all-${stamp}` }),
        },
        { DATABASE_URL: databaseUrl },
      );
      expect(empty.status).toBe(200);
      expect(await empty.json()).toMatchObject({ ok: true, count: 0, approved: [], keys: [], failed: [] });

      for (const index of [1, 2]) {
        const created = await call(
          "/api/tickets",
          {
            method: "POST",
            headers: { ...authHeaders, "cf-connecting-ip": `198.51.100.8${index + 2}` },
            body: JSON.stringify({
              title: `Approve-all fixture ${stamp} ${index}`,
              agent: "humza",
              type: "task",
            }),
          },
          { DATABASE_URL: databaseUrl },
        );
        expect(created.status).toBe(201);
        const ticket = (await created.json()) as { key: string };
        createdKeys.push(ticket.key);
      }

      const approved = await call(
        "/api/desk/actions/approve-all",
        {
          method: "POST",
          headers: { ...authHeaders, "cf-connecting-ip": "198.51.100.82" },
          body: JSON.stringify({ agent: "humza", query: `Approve-all fixture ${stamp}` }),
        },
        { DATABASE_URL: databaseUrl },
      );
      expect(approved.status).toBe(200);
      const body = (await approved.json()) as {
        ok: boolean;
        count: number;
        approved: string[];
        keys: string[];
        failed: { error: string }[];
        results: { undo: unknown }[];
      };
      expect(body.failed).toEqual([]);
      expect(body.count).toBe(2);
      expect(body.keys.sort()).toEqual([...createdKeys].sort());
      expect(body.approved).toHaveLength(2);
      expect(body.results.every((item) => item.undo)).toBe(true);
    } finally {
      for (const key of createdKeys) {
        await call(
          `/api/tickets/${key}`,
          {
            method: "PATCH",
            headers: { ...authHeaders, "cf-connecting-ip": "198.51.100.89" },
            body: JSON.stringify({ status: "cancelled" }),
          },
          { DATABASE_URL: databaseUrl },
        ).catch(() => undefined);
      }
      await client.query("DELETE FROM agent_board_tokens WHERE id = $1", ["test:approve-all:humza"]).catch(() => undefined);
      await client.end();
    }
  });
});
