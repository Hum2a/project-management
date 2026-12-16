import { describe, expect, it } from "vitest";
import {
  DECISION_TEMPLATES,
  classifyTicketRef,
  isSelfRecipient,
  planAssign,
  planConvert,
  planDecisionReply,
  planItemState,
  planPingPerson,
  planSelfMessageSuppression,
  type DecisionItemInput,
} from "../src/decision.ts";

describe("classifyTicketRef", () => {
  it.each([
    ["PRJ-704", "native", "PRJ-704"],
    ["prj-12", "native", "PRJ-12"],
    ["projects:PRJ-12", "native", "PRJ-12"],
    ["linear:ADE-66", "linked", "ADE-66"],
    ["linear:mudkips-army:ADE-66", "linked", "ADE-66"],
    ["ADE-66", "linked", "ADE-66"],
    ["MUD-3", "linked", "MUD-3"],
    ["github:Hum2a/project-management#224", "linked", "Hum2a/project-management#224"],
    ["https://projects.humza.website/issues/PRJ-704", "native", "PRJ-704"],
    ["https://projects.humza.website/issues/linear%3AADE-66", "linked", "ADE-66"],
    ["https://github.com/Hum2a/project-management/pull/224", "linked", "Hum2a/project-management#224"],
    ["https://linear.app/mudkips-army/issue/ADE-66/x", "linked", "ADE-66"],
  ])("%s -> %s %s", (ref, kind, key) => {
    expect(classifyTicketRef(ref)).toMatchObject({ kind, key });
  });

  it.each([null, undefined, "", "  ", "https://example.com/whatever"])("%s -> none", (ref) => {
    expect(classifyTicketRef(ref).kind).toBe("none");
  });

  it("linked refs carry a resolvable issue id", () => {
    expect(classifyTicketRef("ADE-66").issueId).toBe("linear:ADE-66");
    expect(classifyTicketRef("github:Hum2a/x#1").issueId).toBe("github:Hum2a/x#1");
  });
});

describe("isSelfRecipient (aliases count as self)", () => {
  it.each([
    ["humza", "humza", true],
    ["humza", "agent:humza", true],
    ["muse", "turtwig", true],
    ["turtwig", "muse", true],
    ["grok", "mudkip", true],
    ["humza", "muse", false],
    ["muse", "humza", false],
    [null, "humza", false],
    ["humza", null, false],
    [undefined, undefined, false],
  ])("%s -> %s = %s", (identity, recipient, expected) => {
    expect(isSelfRecipient(identity, recipient)).toBe(expected);
  });
});

describe("planDecisionReply matrix", () => {
  const base: DecisionItemInput = { identity: "humza", from: "muse", channel: "ping", pingId: "p1", ticketRef: null };

  it("PRJ-704 regression: own linked ticket, ticket channel, from=assignee=humza", () => {
    for (const ticketRef of ["linear:ADE-66", "ADE-66", "github:Hum2a/project-management#224"]) {
      const plan = planDecisionReply({ identity: "humza", from: "humza", channel: "ticket", ticketRef });
      expect(plan.action).toBe("linked-comment");
      expect(plan).toMatchObject({ self: true });
    }
  });

  it("own native ticket comments natively", () => {
    expect(planDecisionReply({ identity: "humza", from: "humza", channel: "ticket", ticketRef: "PRJ-704" }))
      .toMatchObject({ action: "native-comment", ticketKey: "PRJ-704", self: true });
  });

  it("agent ping about a native ticket still comments (no ping loop)", () => {
    expect(planDecisionReply({ ...base, from: "dot", ticketRef: "PRJ-615" }))
      .toMatchObject({ action: "native-comment", ticketKey: "PRJ-615", self: false });
  });

  it("agent ping about a linked ticket replies in the ping chain", () => {
    expect(planDecisionReply({ ...base, from: "muse", ticketRef: "linear:ADE-66" }))
      .toMatchObject({ action: "ping-reply", to: "muse", pingId: "p1" });
  });

  it("auto blocker ping (sender muse, recipient humza) approves back to muse", () => {
    expect(planDecisionReply({ identity: "humza", from: "muse", channel: "ping", pingId: "p9", ticketRef: "linear:ADE-66" }).action)
      .toBe("ping-reply");
  });

  it("same blocker ping acted on as muse records on the ticket, never self-pings", () => {
    expect(planDecisionReply({ identity: "muse", from: "muse", channel: "ping", pingId: "p9", ticketRef: "linear:ADE-66" }))
      .toMatchObject({ action: "linked-comment", ticketKey: "ADE-66", self: true });
    // Alias identity is still self.
    expect(planDecisionReply({ identity: "turtwig", from: "muse", channel: "ping", pingId: "p9", ticketRef: "linear:ADE-66" }).action)
      .toBe("linked-comment");
  });

  it.each(["ping", "board", "comment", "dialog", "ticket", "notification", "unknown", null])(
    "channel %s: self + linked ticket -> linked comment; self + no ticket/board -> mark-read-only",
    (channel) => {
      expect(planDecisionReply({ identity: "humza", from: "humza", channel, ticketRef: "linear:ADE-66" }).action)
        .toBe("linked-comment");
      expect(planDecisionReply({ identity: "humza", from: "humza", channel, ticketRef: null }).action)
        .toBe("mark-read-only");
      expect(planDecisionReply({ identity: "humza", from: "humza", channel, boardId: "b1", ticketRef: null }).action)
        .toBe("board-reply");
    },
  );

  it.each(["board", "comment", "dialog", "ticket"])(
    "channel %s from another agent (no ping id) -> dialog to that agent",
    (channel) => {
      expect(planDecisionReply({ identity: "humza", from: "dot", channel, ticketRef: "linear:ADE-66" }))
        .toMatchObject({ action: "dialog", to: "dot" });
    },
  );

  it("no sender: ticket comment if possible, else mark-read-only", () => {
    expect(planDecisionReply({ identity: "humza", from: null, channel: "ticket", ticketRef: "ADE-66" }).action).toBe("linked-comment");
    expect(planDecisionReply({ identity: "humza", from: null, channel: "ticket", ticketRef: "PRJ-1" }).action).toBe("native-comment");
    expect(planDecisionReply({ identity: "humza", from: null, channel: "notification" }).action).toBe("mark-read-only");
  });

  it("admin/unknown identity never self-routes, but native still comments", () => {
    expect(planDecisionReply({ identity: null, from: "humza", channel: "ticket", ticketRef: "ADE-66" }))
      .toMatchObject({ action: "dialog", to: "humza" });
    expect(planDecisionReply({ identity: null, from: "humza", channel: "ticket", ticketRef: "PRJ-1" }).action).toBe("native-comment");
  });

  it("invariant sweep: ping/dialog recipients are never the identity", () => {
    const identities = ["humza", "muse", "turtwig", "grok", "mudkip", "dot", null];
    const senders = ["humza", "muse", "turtwig", "grok", "mudkip", "dot", "agent:humza", null];
    const refs = [null, "PRJ-1", "linear:ADE-66", "github:Hum2a/x#1"];
    const channels = ["ping", "board", "comment", "dialog", "ticket", "notification"];
    let checked = 0;
    for (const identity of identities) for (const from of senders) for (const ticketRef of refs) for (const channel of channels) {
      for (const ids of [{ pingId: "p1" }, { boardId: "b1" }, {}]) {
        const plan = planDecisionReply({ identity, from, channel, ticketRef, ...ids });
        checked += 1;
        if (plan.action === "ping-reply" || plan.action === "dialog") {
          expect(isSelfRecipient(identity, plan.to)).toBe(false);
        }
        // Every template body routes identically (body is not routing input).
        for (const template of DECISION_TEMPLATES) expect(template.body.length).toBeGreaterThan(0);
      }
    }
    expect(checked).toBe(7 * 8 * 4 * 6 * 3);
  });
});

describe("decision templates", () => {
  it("approve/reject/default/defer are distinct and non-empty", () => {
    expect(DECISION_TEMPLATES.map((t) => t.id)).toEqual(["approve", "reject", "default", "defer"]);
    expect(new Set(DECISION_TEMPLATES.map((t) => t.body)).size).toBe(4);
  });
});

describe("planAssign audit", () => {
  it("assign to self: native patch / ping reassign / linked comment / mark-read, never a self-ping", () => {
    expect(planAssign({ identity: "humza", from: "muse", ticketRef: "PRJ-1" }, "humza").action).toBe("native-patch");
    expect(planAssign({ identity: "humza", from: "muse", pingId: "p1", ticketRef: "linear:ADE-66" }, "humza"))
      .toMatchObject({ action: "ping-assign", to: "humza", self: true });
    expect(planAssign({ identity: "humza", from: "humza", channel: "ticket", ticketRef: "linear:ADE-66" }, "humza").action)
      .toBe("linked-comment");
    expect(planAssign({ identity: "humza", from: "humza", channel: "board", boardId: "b1" }, "humza").action)
      .toBe("mark-read-only");
  });

  it("assign to another agent pings or reassigns", () => {
    expect(planAssign({ identity: "humza", from: "muse", ticketRef: "linear:ADE-66" }, "dot"))
      .toMatchObject({ action: "ping", to: "dot" });
    expect(planAssign({ identity: "humza", from: "muse", pingId: "p1" }, "dot"))
      .toMatchObject({ action: "ping-assign", to: "dot" });
  });

  it("assigning a ping back to its sender records instead of erroring", () => {
    expect(planAssign({ identity: "humza", from: "muse", pingId: "p1", ticketRef: "linear:ADE-66" }, "muse").action)
      .toBe("linked-comment");
    expect(planAssign({ identity: "humza", from: "muse", pingId: "p1" }, "turtwig").action).toBe("mark-read-only");
  });
});

describe("convert / snooze / archive / ping-person audit", () => {
  it("convert to self is safe; state actions never message anyone", () => {
    expect(planConvert({ identity: "humza", from: "humza" }, "humza")).toMatchObject({ action: "convert", self: true });
    expect(planConvert({ identity: "humza", from: "muse" }, "dot").self).toBe(false);
    expect(planItemState("snoozed").action).toBe("snoozed");
    expect(planItemState("archived").action).toBe("archived");
  });

  it("ping author/assignee suppresses self (aliases too)", () => {
    expect(planPingPerson("humza", "humza").action).toBe("suppress-self");
    expect(planPingPerson("muse", "turtwig").action).toBe("suppress-self");
    expect(planPingPerson("humza", null).action).toBe("suppress-self");
    expect(planPingPerson("humza", "dot")).toMatchObject({ action: "ping", to: "dot" });
  });
});

describe("planSelfMessageSuppression (server defence in depth)", () => {
  it("sole-self with a ticket records a comment", () => {
    expect(planSelfMessageSuppression({ identity: "humza", recipients: ["humza"], ticketRef: "linear:ADE-66", message: "Approved — go ahead." }))
      .toMatchObject({ action: "record-comment", ref: { kind: "linked", key: "ADE-66" } });
    expect(planSelfMessageSuppression({ identity: "humza", recipients: ["agent:humza"], ticketRef: "PRJ-704", message: "Approved" }))
      .toMatchObject({ action: "record-comment", ref: { kind: "native" } });
  });

  it("self among others is stripped, others still get it", () => {
    expect(planSelfMessageSuppression({ identity: "humza", recipients: ["humza", "dot"], ticketRef: null, message: "hi" }))
      .toEqual({ action: "strip-self", recipients: ["dot"] });
  });

  it("sole-self without a ticket still rejects; no-self proceeds", () => {
    expect(planSelfMessageSuppression({ identity: "humza", recipients: ["humza"], message: "hi" }).action).toBe("reject");
    expect(planSelfMessageSuppression({ identity: "humza", recipients: ["dot"], message: "hi" }).action).toBe("proceed");
    expect(planSelfMessageSuppression({ identity: "humza", recipients: ["humza"], ticketRef: "ADE-66", message: "  " }).action).toBe("reject");
  });
});
