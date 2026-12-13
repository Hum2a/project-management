import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assertFreshTimestamp,
  hmacSha256Hex,
  readWebhookTimestamp,
  verifyLinearSignature,
} from "../src/signature.ts";

const secret = "test-webhook-secret";
const body = JSON.stringify({
  type: "Issue",
  action: "create",
  webhookId: "wh-1",
  webhookTimestamp: 1_700_000_000_000,
  data: { id: "issue-1" },
});

describe("Linear webhook signatures", () => {
  it("accepts an HMAC-SHA256 hex digest of the raw body", async () => {
    const digest = await hmacSha256Hex(secret, body);
    expect(await verifyLinearSignature(body, digest, secret)).toBe(true);
    expect(await verifyLinearSignature(body, `sha256=${digest.toUpperCase()}`, secret)).toBe(true);
  });

  it("rejects a wrong secret, a tampered body, and a missing header", async () => {
    const digest = await hmacSha256Hex(secret, body);
    expect(await verifyLinearSignature(body, digest, "other-secret")).toBe(false);
    expect(await verifyLinearSignature(`${body} `, digest, secret)).toBe(false);
    expect(await verifyLinearSignature(body, null, secret)).toBe(false);
    expect(await verifyLinearSignature(body, digest, "")).toBe(false);
    expect(await verifyLinearSignature(body, "not-hex", secret)).toBe(false);
  });

  it("reads webhookTimestamp in milliseconds or seconds", () => {
    expect(readWebhookTimestamp({ webhookTimestamp: 1_700_000_000_000 })).toBe(1_700_000_000_000);
    expect(readWebhookTimestamp({ webhookTimestamp: 1_700_000_000 })).toBe(1_700_000_000_000);
    expect(readWebhookTimestamp({ webhookTimestamp: "nope" })).toBeNull();
    expect(readWebhookTimestamp(null)).toBeNull();
  });

  it("rejects timestamps more than a minute from now", () => {
    const now = 1_700_000_000_000;
    expect(assertFreshTimestamp(now - 30_000, now)).toBe(true);
    expect(assertFreshTimestamp(now + 30_000, now)).toBe(true);
    expect(assertFreshTimestamp(now - 61_000, now)).toBe(false);
    expect(assertFreshTimestamp(now + 61_000, now)).toBe(false);
    expect(assertFreshTimestamp(null, now)).toBe(false);
  });
});

describe("issue retention", () => {
  it("never deletes issue rows in the migration or the write statements", () => {
    const migration = readFileSync(new URL("../../../apps/worker/migrations/0001_init.sql", import.meta.url), "utf8");
    const sql = readFileSync(new URL("../src/sql.ts", import.meta.url), "utf8");
    expect(migration).not.toMatch(/delete\s+from\s+issues/i);
    expect(sql).not.toMatch(/delete\s+from\s+issues/i);
    expect(migration).toMatch(/deleted_at/);
  });
});
