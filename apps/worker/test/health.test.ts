import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";

async function call(path: string, databaseUrl: string) {
  return worker.fetch(new Request(`http://pm.test${path}`), {
    DATABASE_URL: databaseUrl,
    ASSETS: { fetch: async () => new Response("asset") },
  } as never);
}

describe("deep health (PRJ-733)", () => {
  it("plain health stays a cheap liveness probe", async () => {
    const res = await call("/api/health", "");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; database?: string };
    expect(body.ok).toBe(true);
    expect(body.database).toBeUndefined();
  });

  it("deep=1 without a database is 503, not a false ok", async () => {
    const res = await call("/api/health?deep=1", "");
    expect(res.status).toBe(503);
    const body = (await res.json()) as { ok: boolean; database: string };
    expect(body.ok).toBe(false);
    expect(body.database).toBe("unconfigured");
  });
});
