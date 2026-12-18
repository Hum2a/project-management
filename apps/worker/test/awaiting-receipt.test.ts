import { describe, expect, it } from "vitest";
import { pingAwaitingReceipt } from "../src/bot-api.ts";
import type { Sql } from "../src/db.ts";

/**
 * PRJ-987: the ageing list is a single read-only SELECT. Viewing it must
 * never insert a ping or a receipt confirmation.
 */
function fakeSql(rows: Record<string, unknown>[]) {
  const statements: { text: string; params: unknown[] }[] = [];
  const sql = Object.assign(async () => [], {
    query: async (text: string, params: unknown[] = []) => {
      statements.push({ text, params });
      return rows;
    },
  });
  return { sql: sql as unknown as Sql, statements };
}

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "ping-1", sender: "grok", recipient: "muse", kind: "question",
  priority: "normal", message: "please confirm", ticket: "PRJ-9",
  chain_id: "chain-1", parent_id: null, depth: 0,
  created_at: "2026-12-18T09:00:00.000Z", expires_at: "2026-12-25T09:00:00.000Z",
  read_at: null, receipt_confirmed_at: null, receipt_board_post_id: null,
  record: "ping", channel: "ping", external_ref: null, sender_login: null,
  auth_via: null, auto_source: null, snoozed_until: null, archived_at: null,
  starred_at: null, pinned_at: null, context: null, assigned_by: null,
  assigned_at: null, converted_ticket_key: null,
  ...overrides,
});

describe("pingAwaitingReceipt (PRJ-987)", () => {
  const now = Date.parse("2026-12-18T12:00:00.000Z");

  it("returns sender, ower and age, oldest first, from one read-only query", async () => {
    const { sql, statements } = fakeSql([
      row(),
      row({ id: "ping-2", sender: "dot", recipient: "claude", created_at: "2026-12-18T10:30:00.000Z" }),
    ]);
    const result = await pingAwaitingReceipt(sql, 50, now);
    expect(result.count).toBe(2);
    expect(result.thresholdMinutes).toBe(60);
    expect(result.awaiting[0]).toMatchObject({ from: "grok", owedBy: "muse", waitingMinutes: 180 });
    expect(result.awaiting[1]).toMatchObject({ from: "dot", owedBy: "claude", waitingMinutes: 90 });
    expect(statements).toHaveLength(1);
    expect(statements[0]?.text).toContain("read_at IS NULL");
    expect(statements[0]?.text).toContain("receipt_confirmed_at IS NULL");
    expect(statements[0]?.text).toContain("sender <> 'humza'");
    expect(statements[0]?.text).not.toMatch(/INSERT|UPDATE|DELETE/i);
  });

  it("is honestly empty when nothing qualifies", async () => {
    const { sql } = fakeSql([]);
    const result = await pingAwaitingReceipt(sql, 50, now);
    expect(result).toMatchObject({ awaiting: [], count: 0 });
  });
});
