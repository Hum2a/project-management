import { describe, expect, it } from "vitest";
import {
  API_ENDPOINTS,
  parseDialogCreate,
  parsePingCreate,
  planDecisionReply,
  planSelfMessageSuppression,
} from "@pm/core";
import type { Sql } from "../src/db.ts";
import { addIssueComment, TicketError } from "../src/tickets.ts";
import { AGENT_GUIDE_MD, LLMS_TXT } from "../src/api-docs.ts";

/**
 * PRJ-704 worker side: linked-ticket decision comments and graceful
 * self-message suppression. DB-backed route behaviour is covered by
 * the live verification in the PR; here a fake Sql proves the comment
 * writer's shape and that self-notification is filtered out.
 */

const auth = { agent: "humza", login: "Hum2a", via: "github", admin: false } as never;

function fakeSql(issue: Record<string, unknown> | null) {
  const statements: { text: string; params: unknown[] }[] = [];
  const sql = Object.assign(
    async () => [],
    {
      query: async (text: string, params: unknown[] = []) => {
        statements.push({ text, params });
        if (text.includes("FROM issues")) return issue ? [issue] : [];
        return [];
      },
      transaction: async (queries: Promise<unknown>[]) => Promise.all(queries),
      unsafe: (value: string) => value,
    },
  );
  return { sql: sql as unknown as Sql, statements };
}

describe("addIssueComment (linked decision recording)", () => {
  it("records Humza's approval on his own Linear ticket without notifying himself", async () => {
    const { sql, statements } = fakeSql({
      id: "linear-uuid-66", identifier: "ADE-66", display_id: "linear:ADE-66",
      title: "Signed mobile release pipeline", url: "https://linear.app/x/issue/ADE-66",
      agent_key: "humza", source_kind: "linear",
    });
    const comment = await addIssueComment(sql, "linear:ADE-66", "Approved — go ahead.", auth);
    expect(comment).toMatchObject({ key: "ADE-66", recordedOn: "ADE-66", authorAgent: "humza" });
    const insert = statements.find((statement) => statement.text.includes("INSERT INTO comments"));
    expect(insert?.params).toContain("linear-uuid-66");
    expect(insert?.params).toContain("Approved — go ahead.");
    // No board post: the only audience would have been humza himself.
    expect(statements.some((statement) => statement.text.includes("agent_board_posts"))).toBe(false);
  });

  it("resolves bare and GitHub refs, 404s unknown issues", async () => {
    const { sql } = fakeSql({
      id: "gh-1", identifier: "Hum2a/project-management#224", display_id: "github:Hum2a/project-management#224",
      title: "QoL", url: null, agent_key: "muse", source_kind: "github",
    });
    await expect(addIssueComment(sql, "github:Hum2a/project-management#224", "Approved — go ahead.", auth))
      .resolves.toMatchObject({ key: "Hum2a/project-management#224" });
    const missing = fakeSql(null);
    await expect(addIssueComment(missing.sql, "linear:NOPE-1", "Approved", auth))
      .rejects.toBeInstanceOf(TicketError);
  });
});

describe("self-message suppression wiring", () => {
  it("sole-self ping/dialog parse still guards; suppression plan records instead", () => {
    expect(parsePingCreate({ to: "humza", message: "Approved", ticket: "linear:ADE-66" }, "humza"))
      .toMatchObject({ ok: false, error: "cannot ping yourself" });
    expect(parseDialogCreate({ to: "humza", message: "Approved", ticket: "linear:ADE-66" }, "humza"))
      .toMatchObject({ ok: false, error: "cannot message yourself" });
    expect(planSelfMessageSuppression({
      identity: "humza", recipients: ["humza"], ticketRef: "linear:ADE-66", message: "Approved",
    }).action).toBe("record-comment");
  });

  it("self among other recipients is stripped, not an error", () => {
    const ping = parsePingCreate({ to: ["humza", "dot"], message: "hi" }, "humza");
    expect(ping.ok && ping.value.recipients).toEqual(["dot"]);
    expect(ping.ok && ping.value.suppressedSelf).toBe(true);
    const dialog = parseDialogCreate({ to: ["humza", "dot"], message: "hi" }, "humza");
    expect(dialog.ok && dialog.value.recipients).toEqual(["dot"]);
    expect(dialog.ok && dialog.value.suppressedSelf).toBe(true);
  });

  it("decision routing never addresses the identity (worker shares core plan)", () => {
    for (const channel of ["ping", "board", "comment", "dialog", "ticket", "notification"]) {
      const plan = planDecisionReply({
        identity: "humza", from: "humza", channel, pingId: "p1", boardId: "b1", ticketRef: "linear:ADE-66",
      });
      expect(plan.action).toBe("linked-comment");
    }
  });
});

describe("catalog/docs carry the new endpoint and suppression rule", () => {
  it("POST /api/issues/:id/comments is catalogued (274 catalog endpoints)", () => {
    const entry = API_ENDPOINTS.find((row) => row.method === "POST" && row.path === "/api/issues/:id/comments");
    expect(entry?.auth).toBe("agent");
    expect(API_ENDPOINTS.length).toBe(274);
  });

  it("llms.txt and agent guide explain self-decision recording", () => {
    expect(LLMS_TXT).toContain("/api/issues/:id/comments");
    expect(LLMS_TXT).toContain("suppressedSelf");
    expect(AGENT_GUIDE_MD).toContain("/api/issues/:id/comments");
  });
});
