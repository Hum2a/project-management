import { describe, expect, it } from "vitest";
import { SAMPLE_CATALOG } from "../src/sample.ts";
import {
  claimWebhookReceipt,
  markWebhookReceiptApplied,
  parseWebhook,
  receiptReplayAction,
  webhookReceiptId,
  WebhookParseError,
  type WebhookReceipt,
} from "../src/webhook.ts";

const catalog = SAMPLE_CATALOG;

function envelope(partial: Record<string, unknown>) {
  return {
    webhookId: "wh-sample-1",
    webhookTimestamp: 1_700_000_000_000,
    organizationId: "org-sample",
    actor: { id: "user-sample", type: "user", name: "Sample Actor", email: "actor@example.test" },
    ...partial,
  };
}

describe("webhook parsing", () => {
  it("turns an issue update into a snapshot and a state, label, and agent event", () => {
    const parsed = parseWebhook(
      envelope({
        type: "Issue",
        action: "update",
        createdAt: "2026-05-02T12:00:00.000Z",
        updatedFrom: {
          title: "Old title",
          stateId: "state-old",
          labelIds: ["sample:label:muse"],
          updatedAt: "2026-05-01T12:00:00.000Z",
        },
        data: {
          id: "issue-sample",
          identifier: "LAB-9",
          title: "New title",
          description: "Synthetic body",
          priority: 2,
          url: "https://example.test/LAB-9",
          createdAt: "2026-05-01T09:00:00.000Z",
          updatedAt: "2026-05-02T12:00:00.000Z",
          state: { id: "state-new", name: "In Progress", type: "started" },
          team: { id: "team-1", key: "LAB", name: "Sample Lab" },
          labels: [{ id: "sample:label:grok", name: "agent:grok", parent: { id: "sample:label:group" } }],
          labelIds: ["sample:label:grok"],
        },
      }),
      catalog,
    );

    expect(parsed.change.issues).toHaveLength(1);
    const issue = parsed.change.issues[0];
    expect(issue?.id).toBe("issue-sample");
    expect(issue?.agentKey).toBe("grok");
    expect(issue?.deletedAt).toBeNull();
    expect(issue?.touchDeleted).toBe(false);
    const types = parsed.change.events.map((event) => event.eventType);
    expect(types).toContain("state_changed");
    expect(types).toContain("title_changed");
    expect(types).toContain("labels_changed");
    expect(types).toContain("agent_changed");
    const swap = parsed.change.events.find((event) => event.eventType === "agent_changed");
    expect(swap?.payload).toMatchObject({ from: "muse", to: "grok" });
    expect(swap?.externalId).toBe("wh-sample-1:agent");
  });

  it("flags a removed issue and keeps the row in the changeset", () => {
    const parsed = parseWebhook(
      envelope({
        type: "Issue",
        action: "remove",
        webhookId: "wh-remove",
        data: {
          id: "issue-gone",
          identifier: "LAB-3",
          title: "Gone",
          updatedAt: "2026-05-03T00:00:00.000Z",
        },
      }),
      catalog,
    );
    expect(parsed.change.issues[0]?.deletedAt).toBe("2026-05-03T00:00:00.000Z");
    expect(parsed.change.issues[0]?.touchDeleted).toBe(true);
    expect(parsed.change.events.map((event) => event.eventType)).toContain("deleted");
  });

  it("records a pickup comment and an attachment without dropping unknown types", () => {
    const comment = parseWebhook(
      envelope({
        type: "Comment",
        action: "create",
        webhookId: "wh-comment",
        data: {
          id: "comment-1",
          issueId: "issue-sample",
          body: "Picked up by agent:claude",
          createdAt: "2026-05-04T08:00:00.000Z",
          user: { id: "bot-1", name: "Sample Bot" },
        },
      }),
    );
    expect(comment.change.comments[0]?.body).toContain("Picked up");
    expect(comment.change.events[0]?.eventType).toBe("comment");

    const attachment = parseWebhook(
      envelope({
        type: "Attachment",
        action: "create",
        webhookId: "wh-attachment",
        data: {
          id: "attachment-1",
          issueId: "issue-sample",
          title: "PR",
          url: "https://github.com/example/widget/pull/4",
          sourceType: "github",
        },
      }),
    );
    expect(attachment.change.attachments[0]?.url).toContain("/pull/4");
    expect(attachment.change.events[0]?.eventType).toBe("attachment");

    const label = parseWebhook(
      envelope({
        type: "IssueLabel",
        action: "create",
        data: { id: "label-1", name: "agent:opencode", isGroup: false, parentId: "sample:label:group" },
      }),
    );
    expect(label.change.labels[0]?.name).toBe("agent:opencode");

    const unknown = parseWebhook(
      envelope({ type: "Reaction", action: "create", webhookId: "wh-reaction", data: { id: "reaction-1" } }),
    );
    expect(unknown.type).toBe("Reaction");
    expect(unknown.change.issues).toHaveLength(0);
  });

  it("rejects a body that is not an object or has no webhook id", () => {
    expect(() => parseWebhook([])).toThrow(WebhookParseError);
    expect(() => parseWebhook({ type: "Issue", data: { id: "x" } })).toThrow(/id/i);
  });

  it("applies two deliveries of the same webhook and skips a replay", async () => {
    const first = JSON.stringify(envelope({ type: "Issue", action: "create", data: { id: "issue-a", title: "A" } }));
    const second = JSON.stringify(envelope({ type: "Issue", action: "update", data: { id: "issue-a", title: "B" } }));
    const firstId = await webhookReceiptId("delivery-1", first);
    const secondId = await webhookReceiptId("delivery-2", second);
    const replayId = await webhookReceiptId("delivery-1", first);

    expect(firstId).toBe("delivery-1");
    expect(secondId).toBe("delivery-2");
    expect(replayId).toBe(firstId);
    expect(parseWebhook(JSON.parse(first)).webhookId).toBe("wh-sample-1");
    expect(parseWebhook(JSON.parse(second)).webhookId).toBe("wh-sample-1");

    const receipts = new Map<string, WebhookReceipt>();
    const applied: string[] = [];
    for (const id of [firstId, secondId, replayId]) {
      const claim = claimWebhookReceipt(receipts, id, "wh-sample-1");
      if (!claim.apply) continue;
      applied.push(id);
      markWebhookReceiptApplied(receipts, id);
    }

    expect(applied).toEqual(["delivery-1", "delivery-2"]);
    expect(claimWebhookReceipt(receipts, replayId, "wh-sample-1")).toEqual({ apply: false, duplicate: true });
    expect(receipts.get("delivery-1")?.webhookId).toBe("wh-sample-1");
  });

  it("hashes the raw body when Linear-Delivery is missing", async () => {
    const raw = JSON.stringify(envelope({ type: "Issue", action: "create", data: { id: "issue-a" } }));
    const changed = JSON.stringify(envelope({ type: "Issue", action: "update", data: { id: "issue-a", title: "next" } }));
    const hashed = await webhookReceiptId(null, raw);
    const blank = await webhookReceiptId("  ", raw);
    const other = await webhookReceiptId(undefined, changed);

    expect(hashed).toMatch(/^[0-9a-f]{64}$/);
    expect(blank).toBe(hashed);
    expect(other).not.toBe(hashed);

    const receipts = new Map<string, WebhookReceipt>();
    expect(claimWebhookReceipt(receipts, hashed, "wh-sample-1").apply).toBe(true);
    markWebhookReceiptApplied(receipts, hashed);
    expect(claimWebhookReceipt(receipts, await webhookReceiptId(null, raw), "wh-sample-1").duplicate).toBe(true);
    expect(claimWebhookReceipt(receipts, other, "wh-sample-1").apply).toBe(true);
  });

  it("replays an unapplied receipt once and ignores a second replay", () => {
    expect(receiptReplayAction(false)).toBe("apply");
    expect(receiptReplayAction(true)).toBe("noop");
  });

  it("keeps a second workspace's identifier off the original display id", () => {
    const parsed = parseWebhook(
      envelope({
        type: "Issue",
        action: "update",
        data: {
          id: "issue-eng-15",
          identifier: "ENG-15",
          title: "Junior task",
          url: "https://linear.app/lifesmart/issue/ENG-15/junior-task",
          updatedAt: "2026-05-02T12:00:00.000Z",
          labels: [{ id: "ls-label", name: "agent:lifesmart-junior", parent: { id: "ls-group" } }],
        },
      }),
      [{ id: "ls-group", name: "Agent", parentId: null, isGroup: true }, { id: "ls-label", name: "agent:lifesmart-junior", parentId: "ls-group", isGroup: false }],
      { sourceId: "linear:lifesmart", slug: "lifesmart" },
    );
    const issue = parsed.change.issues[0];
    expect(issue?.displayId).toBe("linear:lifesmart:ENG-15");
    expect(issue?.sourceId).toBe("linear:lifesmart");
    expect(issue?.sourceKind).toBe("linear");
    expect(issue?.agentKey).toBe("lifesmart-junior");
    expect(issue?.identifier).toBe("ENG-15");
  });
});
