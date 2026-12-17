import { hashBoardToken } from "@pm/core";
import pg from "pg";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";
import { cleanupExpiredIdempotencyKeys } from "../src/idempotency.ts";
import { getSql } from "../src/db.ts";

const databaseUrl = process.env.DATABASE_URL ?? "";
const enabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");

async function call(path: string, init: RequestInit = {}) {
  const request = new Request(`http://pm.test${path}`, init);
  return worker.fetch(request, {
    DATABASE_URL: databaseUrl,
    ADMIN_TOKEN: "test-admin",
    LINEAR_WEBHOOK_SECRET: "whsec",
    ASSETS: { fetch: async () => new Response("asset") },
  } as never);
}

describe.skipIf(!enabled)("idempotency keys + optimistic concurrency (PRJ-628)", () => {
  it("replays a retried POST, 409s key reuse with a different body, and cleans up expired keys", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const token = "idem-test-muse-token";
    const reset = async () => {
      await client.query("DELETE FROM idempotency_keys WHERE key LIKE 'test-idem:%'");
      await client.query("DELETE FROM agent_board_reads WHERE post_id IN (SELECT id FROM agent_board_posts WHERE title LIKE 'test-idem:%')");
      await client.query("DELETE FROM agent_board_posts WHERE title LIKE 'test-idem:%'");
      await client.query("DELETE FROM agent_board_tokens WHERE id LIKE 'test:idem:%'");
    };
    const post = (body: Record<string, unknown>, key: string, ip: string) =>
      call("/api/board", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "cf-connecting-ip": ip,
          "idempotency-key": key,
        },
        body: JSON.stringify(body),
      });
    try {
      await reset();
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'muse', $2)", [
        "test:idem:muse",
        await hashBoardToken(token),
      ]);
      const body = { kind: "update", title: "test-idem: once only", body: "Retry me.", audience: ["muse"] };

      const first = await post(body, "test-idem:board-1", "198.51.100.60");
      expect(first.status).toBe(201);
      expect(first.headers.get("idempotency-replayed")).toBe("false");
      const firstBody = (await first.json()) as { id: string };

      const retry = await post(body, "test-idem:board-1", "198.51.100.61");
      expect(retry.status).toBe(201);
      expect(retry.headers.get("idempotency-replayed")).toBe("true");
      expect(((await retry.json()) as { id: string }).id).toBe(firstBody.id);

      const count = await client.query(
        "SELECT count(*)::int AS n FROM agent_board_posts WHERE title = 'test-idem: once only'",
      );
      expect(count.rows[0].n).toBe(1);

      const conflict = await post({ ...body, body: "Different." }, "test-idem:board-1", "198.51.100.62");
      expect(conflict.status).toBe(409);

      const invalid = await post(body, "has spaces", "198.51.100.63");
      expect(invalid.status).toBe(400);

      // Expired keys are cleaned up and the key becomes reusable.
      await client.query(
        "UPDATE idempotency_keys SET expires_at = now() - interval '1 minute' WHERE key = 'test-idem:board-1'",
      );
      expect(await cleanupExpiredIdempotencyKeys(getSql(databaseUrl))).toBeGreaterThanOrEqual(1);
      const reused = await post({ ...body, title: "test-idem: after expiry" }, "test-idem:board-1", "198.51.100.64");
      expect(reused.status).toBe(201);
      expect(reused.headers.get("idempotency-replayed")).toBe("false");
    } finally {
      await reset();
      await client.end();
    }
  });

  it("stale PATCH returns 409 with the current ticket and changes nothing; fresh precondition succeeds", async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    const token = "idem-test-muse-token-2";
    const reset = async () => {
      await client.query("DELETE FROM idempotency_keys WHERE key LIKE 'test-idem:%'");
      await client.query("DELETE FROM agent_board_tokens WHERE id LIKE 'test:idem:%'");
    };
    const write = (path: string, method: string, body: Record<string, unknown>, ip: string, headers: Record<string, string> = {}) =>
      call(path, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "cf-connecting-ip": ip,
          ...headers,
        },
        body: JSON.stringify(body),
      });
    try {
      await reset();
      await client.query("INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ($1, 'muse', $2)", [
        "test:idem:muse2",
        await hashBoardToken(token),
      ]);

      const created = await write("/api/tickets", "POST", { type: "task", title: "test-idem: concurrency", status: "todo" }, "198.51.100.70", {
        "idempotency-key": "test-idem:ticket-1",
      });
      expect(created.status).toBe(201);
      const ticket = (await created.json()) as { key: string; updatedAt: string };
      const replay = await write("/api/tickets", "POST", { type: "task", title: "test-idem: concurrency", status: "todo" }, "198.51.100.71", {
        "idempotency-key": "test-idem:ticket-1",
      });
      expect(replay.status).toBe(201);
      expect(((await replay.json()) as { key: string }).key).toBe(ticket.key);

      const read = await call(`/api/tickets/${ticket.key}`);
      expect(read.headers.get("etag")).toBe(`"${ticket.updatedAt}"`);

      const stale = await write(
        `/api/tickets/${ticket.key}`,
        "PATCH",
        { title: "test-idem: stale overwrite" },
        "198.51.100.72",
        { "if-match": '"2020-01-01T00:00:00.000Z"' },
      );
      expect(stale.status).toBe(409);
      const staleBody = (await stale.json()) as { error: string; updatedAt: string; ticket: { title: string } };
      expect(staleBody.updatedAt).toBe(ticket.updatedAt);
      expect(staleBody.ticket.title).toBe("test-idem: concurrency");

      const staleBodyField = await write(
        `/api/tickets/${ticket.key}`,
        "PATCH",
        { title: "test-idem: stale overwrite", expectedUpdatedAt: "2020-01-01T00:00:00.000Z" },
        "198.51.100.73",
      );
      expect(staleBodyField.status).toBe(409);

      const fresh = await write(
        `/api/tickets/${ticket.key}`,
        "PATCH",
        { title: "test-idem: fresh update" },
        "198.51.100.74",
        { "if-match": `"${ticket.updatedAt}"` },
      );
      expect(fresh.status).toBe(200);
      const freshBody = (await fresh.json()) as { title: string; updatedAt: string };
      expect(freshBody.title).toBe("test-idem: fresh update");
      expect(freshBody.updatedAt).not.toBe(ticket.updatedAt);
      expect(fresh.headers.get("etag")).toBe(`"${freshBody.updatedAt}"`);

      // The pre-update precondition is now stale.
      const nowStale = await write(
        `/api/tickets/${ticket.key}`,
        "PATCH",
        { title: "test-idem: too late" },
        "198.51.100.75",
        { "if-match": `"${ticket.updatedAt}"` },
      );
      expect(nowStale.status).toBe(409);
    } finally {
      await reset();
      await client.end();
    }
  });
});
