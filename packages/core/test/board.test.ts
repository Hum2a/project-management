import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  hashBoardToken,
  isUnreadFor,
  parseBoardInboxQuery,
  parseBoardListQuery,
  parseBoardPost,
  parseMarkRead,
  unreadPosts,
  type BoardPostView,
} from "../src/board.ts";

const now = Date.parse("2026-12-14T12:00:00.000Z");

function post(overrides: Partial<BoardPostView> = {}): BoardPostView {
  return {
    id: "p1",
    author: "muse",
    audience: "all",
    createdAt: "2026-12-14T10:00:00.000Z",
    expiresAt: null,
    ...overrides,
  };
}

describe("board auth scoping", () => {
  it("lets a token post only as its own agent", () => {
    const own = parseBoardPost({ kind: "update", title: "Morning", body: "Shipped it." }, "grok");
    expect(own.ok).toBe(true);
    if (own.ok) expect(own.value.author).toBe("grok");

    const alias = parseBoardPost({ author: "mudkip", kind: "done", title: "Alias", body: "Same agent." }, "grok");
    expect(alias.ok).toBe(true);
    if (alias.ok) expect(alias.value.author).toBe("grok");

    const other = parseBoardPost({ author: "muse", kind: "update", title: "Nope", body: "Wrong agent." }, "grok");
    expect(other).toEqual({ ok: false, status: 403, error: "token cannot act as another agent" });

    const aliasedOther = parseBoardPost({ author: "mudkip", kind: "update", title: "Nope", body: "Wrong agent." }, "muse");
    expect(aliasedOther).toEqual({ ok: false, status: 403, error: "token cannot act as another agent" });

    const unknown = parseBoardPost({ author: "not-a-bot", kind: "update", title: "Nope", body: "Unknown." }, "grok");
    expect(unknown).toEqual({ ok: false, status: 400, error: "unknown agent" });

    const stranger = parseBoardPost({ kind: "update", title: "Nope", body: "Unknown token." }, "not-a-bot");
    expect(stranger).toEqual({ ok: false, status: 401, error: "unauthorized" });
  });

  it("lets a token mark read only as itself", () => {
    expect(parseMarkRead({ all: true }, "dot").ok).toBe(true);
    expect(parseMarkRead({ agent: "turtwig", all: true }, "muse")).toMatchObject({ ok: true, value: { agent: "muse", all: true } });
    expect(parseMarkRead({ agent: "grok", post_ids: ["post-1"] }, "muse")).toEqual({
      ok: false,
      status: 403,
      error: "token cannot act as another agent",
    });
    expect(parseMarkRead({ for: "not-a-bot", all: true }, "grok")).toEqual({ ok: false, status: 400, error: "unknown agent" });
  });

  it("hashes tokens with SHA-256 so the CLI and the worker match", async () => {
    const token = "board-test-token";
    const expected = createHash("sha256").update(token, "utf8").digest("hex");
    expect(await hashBoardToken(token)).toBe(expected);
  });
});

describe("board unread", () => {
  const posts = [
    post({ id: "new", createdAt: "2026-12-14T11:00:00.000Z", audience: ["grok", "dot"] }),
    post({ id: "old", createdAt: "2026-12-14T09:00:00.000Z" }),
    post({ id: "read", createdAt: "2026-12-14T11:30:00.000Z" }),
    post({ id: "expired", createdAt: "2026-12-14T11:45:00.000Z", expiresAt: "2026-12-14T11:50:00.000Z" }),
    post({ id: "elsewhere", createdAt: "2026-12-14T11:40:00.000Z", audience: ["muse"] }),
  ];
  const reads = new Map<string, string | null>([["read", "2026-12-14T11:31:00.000Z"]]);

  it("keeps a post unread until that agent has a receipt, and drops expired or other audiences", () => {
    expect(isUnreadFor(posts[0]!, "grok", null, now)).toBe(true);
    expect(isUnreadFor(posts[1]!, "grok", null, now)).toBe(true);
    expect(isUnreadFor(posts[2]!, "grok", reads.get("read") ?? null, now)).toBe(false);
    expect(isUnreadFor(posts[3]!, "grok", null, now)).toBe(false);
    expect(isUnreadFor(posts[4]!, "grok", null, now)).toBe(false);
    expect(unreadPosts(posts, "grok", reads, now).map((item) => item.id)).toEqual(["new", "old"]);
  });
});

describe("board validation", () => {
  it("rejects unknown agents, bad kinds, oversized fields, and a string audience", () => {
    expect(parseBoardPost({ kind: "note", title: "Hi", body: "There" }, "grok")).toMatchObject({ ok: false, error: "invalid kind" });
    expect(parseBoardPost({ kind: "update", title: " ", body: "There" }, "grok")).toMatchObject({ ok: false, error: "invalid title" });
    expect(parseBoardPost({ kind: "update", title: "x".repeat(161), body: "There" }, "grok")).toMatchObject({ ok: false, error: "invalid title" });
    expect(parseBoardPost({ kind: "update", title: "Hi", body: "x".repeat(8001) }, "grok")).toMatchObject({ ok: false, error: "invalid body" });
    expect(parseBoardPost({ kind: "heads-up", title: "Hi", body: "There", links: ["javascript:alert(1)"] }, "grok")).toMatchObject({
      ok: false,
      error: "invalid link",
    });
    expect(parseBoardPost({ kind: "needs-help", title: "Hi", body: "There", audience: "grok" }, "dot")).toMatchObject({
      ok: false,
      error: "invalid audience",
    });
    expect(parseBoardPost({ kind: "done", title: "Hi", body: "There", audience: ["not-a-bot"] }, "dot")).toMatchObject({
      ok: false,
      error: "unknown agent",
    });
    expect(parseBoardPost({ kind: "update", title: "Hi", body: "There", expires_at: "soon" }, "dot")).toMatchObject({
      ok: false,
      error: "invalid expires_at",
    });

    const accepted = parseBoardPost(
      {
        kind: "needs-help",
        title: " Review ",
        body: "Look at LAB-1.",
        links: ["LAB-1", "https://example.test/lab-1", "LAB-1"],
        audience: ["mudkip", "persona-bot"],
        expiresAt: "2026-12-15T00:00:00.000Z",
      },
      "lifesmart-junior",
    );
    expect(accepted).toMatchObject({
      ok: true,
      value: {
        author: "lifesmart-junior",
        kind: "needs-help",
        title: "Review",
        links: ["LAB-1", "https://example.test/lab-1"],
        audience: ["grok", "persona-bot"],
        expiresAt: "2026-12-15T00:00:00.000Z",
      },
    });
  });

  it("requires for when unread is set, and canonicalizes aliases", () => {
    expect(parseBoardListQuery({ unread: "1" })).toEqual({ ok: false, status: 400, error: "unread requires for" });
    expect(parseBoardListQuery({ agent: "not a key" })).toMatchObject({ ok: false, error: "unknown agent" });
    expect(parseBoardListQuery({ for: "turtwig", since: "not-a-date" })).toMatchObject({ ok: false, error: "invalid since" });
    const query = parseBoardListQuery({ agent: "mudkip", for: "turtwig", kind: "done", unread: "1", since: "2026-12-01T00:00:00.000Z" });
    expect(query).toMatchObject({
      ok: true,
      value: { author: "grok", viewer: "muse", kind: "done", unread: true, since: "2026-12-01T00:00:00.000Z" },
    });
    expect(parseBoardInboxQuery({})).toEqual({ ok: false, status: 400, error: "for is required" });
    expect(parseBoardInboxQuery({ for: "  " })).toEqual({ ok: false, status: 400, error: "for is required" });
    expect(parseBoardInboxQuery({ for: "mudkip" })).toEqual({ ok: true, value: "grok" });
    expect(parseBoardInboxQuery({ for: "not-a-bot" })).toEqual({ ok: false, status: 400, error: "unknown agent" });
    expect(parseMarkRead({ all: true, post_ids: ["abc"] }, "grok")).toMatchObject({ ok: false, error: "pass post_ids or all, not both" });
    expect(parseMarkRead({ post_ids: ["ok-id"] }, "bgr8m8")).toMatchObject({ ok: true, value: { agent: "bgr8m8", postIds: ["ok-id"] } });
  });
});
