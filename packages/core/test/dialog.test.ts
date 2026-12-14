import { describe, expect, it } from "vitest";
import { DIALOG_LIMITS, parseDialogCreate, parseDialogListQuery } from "../src/dialog.ts";

describe("parseDialogCreate", () => {
  it("keeps plain text, defaults the channel, and canonicalises the sender", () => {
    const message = "  hello\n  **not bold**\n<script>alert(1)</script>";
    const parsed = parseDialogCreate({ to: "mudkip", message }, "turtwig");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toMatchObject({
      sender: "muse",
      recipients: ["grok"],
      channel: "direct",
      message,
      ticket: null,
      replyTo: null,
      externalRef: null,
    });
  });

  it("rejects spoofing, self-sends, broadcast, and over-long messages", () => {
    expect(parseDialogCreate({ from: "grok", to: "dot", message: "hi" }, "muse")).toMatchObject({ ok: false, status: 403 });
    expect(parseDialogCreate({ to: "muse", message: "hi" }, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseDialogCreate({ to: "all", message: "hi" }, "humza")).toMatchObject({ ok: false, status: 400, error: "name recipients" });
    expect(parseDialogCreate({ message: "hi" }, "muse")).toMatchObject({ ok: false, status: 400, error: "to is required" });
    expect(parseDialogCreate({ to: "grok", message: "x".repeat(DIALOG_LIMITS.message + 1) }, "muse")).toMatchObject({ ok: false, status: 400 });
    expect(parseDialogCreate({ to: "grok", message: "hi", channel: "Not A Channel" }, "muse")).toMatchObject({ ok: false, status: 400 });
    const max = parseDialogCreate({ to: "grok", message: "x".repeat(DIALOG_LIMITS.message), channel: "grok-bot-direct", externalRef: "msg-1" }, "muse");
    expect(max.ok && max.value.channel).toBe("grok-bot-direct");
    expect(max.ok && max.value.externalRef).toBe("msg-1");
  });
});

describe("parseDialogListQuery", () => {
  it("accepts an open log and a pair filter", () => {
    expect(parseDialogListQuery({})).toMatchObject({ ok: true, value: { agent: null, between: null, limit: DIALOG_LIMITS.listDefault } });
    const pair = parseDialogListQuery({ between: "mudkip, turtwig", channel: "ping", since: "2026-12-14T00:00:00.000Z", limit: "2" });
    expect(pair).toMatchObject({
      ok: true,
      value: { between: ["grok", "muse"], channel: "ping", limit: 2 },
    });
  });

  it("rejects a missing partner, a bad cursor, and an unknown agent", () => {
    expect(parseDialogListQuery({ between: "muse" })).toMatchObject({ ok: false, status: 400 });
    expect(parseDialogListQuery({ between: "muse,muse" })).toMatchObject({ ok: false, status: 400 });
    expect(parseDialogListQuery({ agent: "not-a-bot" })).toMatchObject({ ok: false, status: 400, error: "unknown agent" });
    expect(parseDialogListQuery({ cursor: "has space" })).toMatchObject({ ok: false, status: 400 });
    expect(parseDialogListQuery({ since: "yesterday" })).toMatchObject({ ok: false, status: 400 });
  });
});
