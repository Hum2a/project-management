import { describe, expect, it } from "vitest";
import { DECISION_TEMPLATES } from "@pm/core";
import { assignRequest, canDecide, replyHint, replyRequest, type DecisionItemInput } from "@/lib/item-actions";
import { DECISION_TEMPLATES as QOL_TEMPLATES } from "@/lib/qol";

const ownLinked: DecisionItemInput = {
  identity: "humza", from: "humza", channel: "ticket", ticketRef: "linear:ADE-66",
};

describe("replyRequest (PRJ-704)", () => {
  it.each(DECISION_TEMPLATES.map((t) => [t.id, t.body] as const))(
    "%s on own linked ticket records a linked comment, never a self-message",
    (_id, body) => {
      const { plan, request, toast } = replyRequest(ownLinked, body);
      expect(plan.action).toBe("linked-comment");
      expect(request?.path).toBe("/api/issues/linear%3AADE-66/comments");
      expect(request?.body).toEqual({ body });
      expect(toast).toContain("ADE-66");
      expect(toast).toContain("no need to message yourself");
    },
  );

  it("free-text reply on own GitHub ticket records there too", () => {
    const { request } = replyRequest({ ...ownLinked, ticketRef: "github:Hum2a/project-management#224" }, "Ship it");
    expect(request?.path).toBe("/api/issues/github%3AHum2a%2Fproject-management%23224/comments");
  });

  it("own native ticket comments natively", () => {
    const { request, toast } = replyRequest({ ...ownLinked, ticketRef: "PRJ-704" }, "Approved — go ahead.");
    expect(request?.path).toBe("/api/tickets/PRJ-704/comments");
    expect(toast).toBe("Recorded on PRJ-704");
  });

  it("approve agent ping replies in-chain to the agent", () => {
    const { plan, request } = replyRequest(
      { identity: "humza", from: "dot", channel: "ping", pingId: "p1", ticketRef: "linear:ADE-66" },
      "Approved — go ahead.",
    );
    expect(plan.action).toBe("ping-reply");
    expect(request?.path).toBe("/api/pings");
    expect(request?.body).toMatchObject({ to: "dot", replyTo: "p1", ticket: "linear:ADE-66" });
  });

  it("approve auto blocker ping as humza goes to muse; as muse records on ticket", () => {
    const item = { from: "muse", channel: "ping", pingId: "p9", ticketRef: "linear:ADE-66" };
    expect(replyRequest({ ...item, identity: "humza" }, "Approved — go ahead.").request?.body).toMatchObject({ to: "muse" });
    const asMuse = replyRequest({ ...item, identity: "muse" }, "Approved — go ahead.");
    expect(asMuse.request?.path).toContain("/api/issues/");
    expect(asMuse.plan.action).toBe("linked-comment");
  });

  it("board/dialog/comment items from another agent use dialog; own board post uses thread reply", () => {
    for (const channel of ["board", "comment", "dialog", "ticket"]) {
      const { request } = replyRequest({ identity: "humza", from: "dot", channel, boardId: "b1", ticketRef: null }, "hi");
      expect(request?.path).toBe("/api/dialog");
      expect(request?.body).toMatchObject({ to: "dot" });
    }
    const own = replyRequest({ identity: "humza", from: "humza", channel: "board", boardId: "b1", ticketRef: null }, "Approved — go ahead.");
    expect(own.request?.path).toBe("/api/board/b1/replies");
  });

  it("self with nowhere to record is mark-read-only success, no request", () => {
    const { plan, request, toast } = replyRequest(
      { identity: "humza", from: "humza", channel: "dialog", ticketRef: null },
      "Approved — go ahead.",
    );
    expect(plan.action).toBe("mark-read-only");
    expect(request).toBeNull();
    expect(toast).toContain("no need to message yourself");
  });

  it("invariant sweep: no request ever addresses the identity", () => {
    const identities = ["humza", "muse", "turtwig", "dot"];
    const senders = ["humza", "muse", "turtwig", "dot", null];
    const refs = [null, "PRJ-1", "linear:ADE-66", "github:Hum2a/x#1"];
    for (const identity of identities) for (const from of senders) for (const ticketRef of refs) {
      for (const channel of ["ping", "board", "comment", "dialog", "ticket", "notification"]) {
        const { request } = replyRequest(
          { identity, from, channel, pingId: "p1", boardId: "b1", ticketRef },
          "Approved — go ahead.",
        );
        const to = request?.body.to;
        if (typeof to === "string") {
          const canonical = to === "turtwig" ? "muse" : to;
          const me = identity === "turtwig" ? "muse" : identity;
          expect(canonical).not.toBe(me);
        }
      }
    }
  });

  it("hints explain self-recording; controls always usable; qol templates match core", () => {
    expect(replyHint(ownLinked)).toContain("won't message yourself");
    expect(replyHint({ identity: "humza", from: "dot", channel: "ping", pingId: "p1" })).toContain("Dot (GPT)");
    expect(canDecide(ownLinked)).toBe(true);
    expect(QOL_TEMPLATES).toEqual(DECISION_TEMPLATES.map((t) => ({ ...t })));
  });
});

describe("assignRequest audit", () => {
  it("assign to self never pings self", () => {
    expect(assignRequest({ ...ownLinked, title: "ADE-66" }, "humza").request?.path).toContain("/api/issues/");
    expect(assignRequest({ identity: "humza", from: "muse", pingId: "p1", title: "x" }, "humza").request?.path)
      .toBe("/api/pings/p1/assign");
    const nowhere = assignRequest({ identity: "humza", from: "humza", channel: "board", boardId: "b1", title: "x" }, "humza");
    expect(nowhere.request).toBeNull();
    expect(nowhere.toast).toContain("no self-ping");
  });

  it("assign to another agent: native patch, ping reassign, or ping", () => {
    expect(assignRequest({ identity: "humza", from: "muse", ticketRef: "PRJ-1", title: "x" }, "dot").request)
      .toMatchObject({ path: "/api/tickets/PRJ-1", method: "PATCH", body: { agent: "dot" } });
    expect(assignRequest({ identity: "humza", from: "muse", pingId: "p1", title: "x" }, "dot").request?.path)
      .toBe("/api/pings/p1/assign");
    expect(assignRequest({ identity: "humza", from: "muse", ticketRef: "linear:ADE-66", title: "Ship" }, "dot").request?.body)
      .toMatchObject({ to: "dot" });
  });

  it("assign back to ping sender records on ticket instead of erroring", () => {
    const { request } = assignRequest(
      { identity: "humza", from: "muse", pingId: "p1", ticketRef: "linear:ADE-66", title: "x" },
      "muse",
    );
    expect(request?.path).toContain("/api/issues/");
  });
});
