import { describe, expect, it } from "vitest";
import { makeDeskUndo, parseDeskAction } from "@pm/core";
import type { Sql } from "../src/db.ts";
import { DeskActionError, runDeskAction, runDeskUndo } from "../src/desk-actions.ts";

/**
 * PRJ-983 worker side: one-tap desk actions against a recording fake Sql.
 * The self-approve matrix itself is core-tested; here we prove execution
 * wiring — recorded-only linked decisions, ping replies to other agents,
 * inbox state capture for undo, and undo guards.
 */

const humza = { agent: "humza", login: "Hum2a", via: "github" } as never;
const muse = { agent: "muse", login: "Hum2a", via: "github" } as never;

interface Fixture {
  issue?: Record<string, unknown> | null;
  ping?: Record<string, unknown> | null;
}

function fakeSql(fixture: Fixture) {
  const statements: { text: string; params: unknown[] }[] = [];
  const run = async (text: string, params: unknown[] = []) => {
    statements.push({ text, params });
    if (text.includes("count(*)")) return [{ count: 0 }];
    if (text.includes("FROM agent_pings") && text.includes("sender, recipient, ticket")) {
      return fixture.ping ? [fixture.ping] : [];
    }
    if (text.includes("SELECT sender, recipient, chain_id, depth FROM agent_pings")) {
      return fixture.ping ? [{ sender: fixture.ping.sender, recipient: fixture.ping.recipient, chain_id: "chain-1", depth: 0 }] : [];
    }
    if (text.includes("FROM issues")) return fixture.issue ? [fixture.issue] : [];
    if (text.includes("INSERT INTO agent_pings")) {
      return [
        {
          id: "ping-new",
          sender: "humza",
          recipient: "muse",
          kind: "heads-up",
          priority: "normal",
          message: "Approved — go ahead.",
          ticket: null,
          created_at: new Date().toISOString(),
          expires_at: null,
          read_at: null,
          archived_at: null,
          snoozed_until: null,
          starred_at: null,
          pinned_at: null,
          chain_id: "chain-1",
          depth: 1,
          reply_to: "ping-1",
          record: "ping",
        },
      ];
    }
    if (text.includes("UPDATE comments")) return [{ id: "comment-1" }];
    if (text.includes("UPDATE agent_pings")) return [{ id: "ping-1" }];
    return [];
  };
  const sql = Object.assign((strings: TemplateStringsArray, ...params: unknown[]) => run(strings.join(" ? "), params), {
    query: run,
    transaction: async (queries: Promise<unknown>[]) => Promise.all(queries),
    unsafe: (value: string) => value,
  });
  return { sql: sql as unknown as Sql, statements };
}

const action = (body: unknown) => {
  const parsed = parseDeskAction(body);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

const ownLinkedIssue = {
  id: "linear-uuid-4",
  identifier: "MUD-4",
  display_id: "linear:MUD-4",
  title: "Steam page",
  url: null,
  agent_key: "humza",
  source_kind: "linear",
};

describe("runDeskAction", () => {
  it("approve own linked ticket: recorded comment, no self-message", async () => {
    const { sql, statements } = fakeSql({ issue: ownLinkedIssue });
    const result = await runDeskAction(
      sql,
      action({
        action: "approve",
        target: { channel: "ticket", ticketRef: "MUD-4" },
      }),
      humza,
    );
    expect(result.route).toBe("linked-comment");
    expect(result.recordedOnly).toBe(true);
    expect(result.message).toContain("no self-message");
    expect(statements.some((s) => s.text.includes("INSERT INTO agent_pings"))).toBe(false);
    expect(statements.some((s) => s.text.includes("INSERT INTO comments"))).toBe(true);
    expect(result.undo.steps[0]?.kind).toBe("comment");
  });

  it("done linked ticket: recorded only, undo deletes the comment", async () => {
    const { sql } = fakeSql({ issue: ownLinkedIssue });
    const result = await runDeskAction(
      sql,
      action({
        action: "done",
        target: { ticketRef: "MUD-4" },
      }),
      humza,
    );
    expect(result).toMatchObject({ route: "linked-comment", recordedOnly: true });
    const undone = await runDeskUndo(sql, result.undo, humza);
    expect(undone).toMatchObject({ ok: true, undone: "done", redo: null });
  });

  it("approve another agent's ping: ping reply + correction undo step", async () => {
    const { sql, statements } = fakeSql({
      ping: {
        id: "ping-1",
        sender: "muse",
        recipient: "humza",
        ticket: null,
        read_at: null,
        archived_at: null,
      },
    });
    const result = await runDeskAction(
      sql,
      action({
        action: "approve",
        target: { channel: "ping", pingId: "ping-1" },
      }),
      humza,
    );
    expect(result.route).toBe("ping-reply");
    expect(result.message).toContain("reply sent to muse");
    expect(result.undo.steps.map((step) => step.kind)).toEqual(["correction", "inbox-state"]);
    expect(statements.some((s) => s.text.includes("INSERT INTO agent_pings"))).toBe(true);
  });

  it("someone else's ping is 403; unknown ping is 404", async () => {
    const { sql } = fakeSql({
      ping: { id: "ping-1", sender: "grok", recipient: "dot", ticket: null, read_at: null, archived_at: null },
    });
    await expect(
      runDeskAction(
        sql,
        action({
          action: "done",
          target: { channel: "ping", pingId: "ping-1" },
        }),
        muse,
      ),
    ).rejects.toMatchObject({ status: 403 });
    const missing = fakeSql({ ping: null });
    await expect(
      runDeskAction(
        missing.sql,
        action({
          action: "done",
          target: { channel: "ping", pingId: "nope" },
        }),
        humza,
      ),
    ).rejects.toBeInstanceOf(DeskActionError);
  });

  it("unblock a blocked ping with no ticket: mark-read success, not a 400 bounce-back", async () => {
    const { sql } = fakeSql({
      ping: { id: "ping-1", sender: "muse", recipient: "humza", ticket: null, read_at: null, archived_at: null },
    });
    const result = await runDeskAction(
      sql,
      action({ action: "unblock", target: { channel: "ping", pingId: "ping-1" } }),
      humza,
    );
    expect(result).toMatchObject({ ok: true, route: "mark-read-only" });
    expect(result.message).toContain("no ticket attached");
  });

  it("unblock linked ticket clears relations + blocked flag, not just a comment", async () => {
    const { sql, statements } = fakeSql({ issue: ownLinkedIssue });
    const result = await runDeskAction(
      sql,
      action({ action: "unblock", target: { ticketRef: "MUD-4" } }),
      humza,
    );
    expect(result.message).toContain("unblocked in Projects");
    expect(statements.some((s) => s.text.includes("DELETE FROM issue_relations"))).toBe(true);
    expect(statements.some((s) => s.text.includes("blocked = false"))).toBe(true);
  });

  it("undo is actor-bound (humza excepted)", async () => {
    const { sql } = fakeSql({});
    const undo = makeDeskUndo("done", "muse", [{ kind: "comment", commentId: "comment-1", ticketKey: null }]);
    await expect(runDeskUndo(sql, undo, { agent: "grok", login: null, via: "board" } as never)).rejects.toMatchObject({ status: 403 });
    await expect(runDeskUndo(sql, undo, humza)).resolves.toMatchObject({ ok: true });
  });
});
