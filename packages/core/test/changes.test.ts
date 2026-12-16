import { describe, expect, it } from "vitest";
import {
  classifyChange,
  decodeChangeCursor,
  encodeChangeCursor,
  pageChanges,
  parseChangesQuery,
  type ChangeItem,
} from "../src/changes.ts";

const T = (minute: number) => `2026-12-16T10:${String(minute).padStart(2, "0")}:00.000Z`;

function item(id: string, changedAt: string, action: ChangeItem["action"] = "updated"): ChangeItem {
  return {
    id, type: "tickets", action, entityId: id, key: null, title: null, status: null,
    agent: null, projectId: null, changedAt, createdAt: changedAt, updatedAt: changedAt,
    deletedAt: action === "deleted" ? changedAt : null, url: null, fetch: null, extra: {},
  };
}

describe("changes cursor", () => {
  it("round-trips (at, id), including ids with colons and unicode", () => {
    const cursor = { at: T(5), id: "comment:projects:comment:ü-1" };
    expect(decodeChangeCursor(encodeChangeCursor(cursor))).toEqual(cursor);
  });

  it("rejects garbage and foreign payloads", () => {
    expect(decodeChangeCursor("not-a-cursor!!")).toBeNull();
    expect(decodeChangeCursor(btoa(JSON.stringify({ v: 2, at: T(1), id: "x" })))).toBeNull();
    expect(decodeChangeCursor(btoa(JSON.stringify({ v: 1, at: "nope", id: "x" })))).toBeNull();
  });
});

describe("parseChangesQuery", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");

  it("defaults to roughly the last 24h (hour-floored for a stable ETag), all types, limit 50", () => {
    const parsed = parseChangesQuery({}, new Date("2026-12-16T12:34:56.000Z"));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.cursor).toEqual({ at: "2026-12-15T13:00:00.000Z", id: "" });
    // Same hour, later minute: identical default window.
    const again = parseChangesQuery({}, new Date("2026-12-16T12:59:00.000Z"));
    expect(again.ok && again.value.cursor).toEqual(parsed.value.cursor);
    expect(parsed.value.explicitSince).toBe(false);
    expect(parsed.value.types).toEqual(["tickets", "issues", "comments", "board", "pings"]);
    expect(parsed.value.limit).toBe(50);
  });

  it("accepts an ISO since and an opaque cursor since", () => {
    const iso = parseChangesQuery({ since: "2026-12-16T09:00:00Z" }, now);
    expect(iso.ok && iso.value.cursor).toEqual({ at: "2026-12-16T09:00:00.000Z", id: "" });
    const cursor = encodeChangeCursor({ at: T(3), id: "ticket:x" });
    const opaque = parseChangesQuery({ since: cursor }, now);
    expect(opaque.ok && opaque.value.cursor).toEqual({ at: T(3), id: "ticket:x" });
  });

  it("validates types, limit and since; caps limit at 200", () => {
    expect(parseChangesQuery({ types: "tickets,nope" }, now)).toMatchObject({ ok: false, status: 400 });
    expect(parseChangesQuery({ limit: "0" }, now)).toMatchObject({ ok: false });
    expect(parseChangesQuery({ limit: "2.5" }, now)).toMatchObject({ ok: false });
    expect(parseChangesQuery({ since: "yesterday-ish" }, now)).toMatchObject({ ok: false });
    const capped = parseChangesQuery({ limit: "9999", types: "pings,tickets" }, now);
    expect(capped.ok && capped.value.limit).toBe(200);
    // Types come back in canonical order regardless of input order.
    expect(capped.ok && capped.value.types).toEqual(["tickets", "pings"]);
  });
});

describe("classifyChange", () => {
  it("created when creation is the latest event", () => {
    expect(classifyChange({ createdAt: T(1), updatedAt: T(1), deletedAt: null, changedAt: T(1) })).toBe("created");
    expect(classifyChange({ createdAt: T(1), updatedAt: null, deletedAt: null, changedAt: T(1) })).toBe("created");
  });

  it("updated for patches and status changes after creation", () => {
    expect(classifyChange({ createdAt: T(1), updatedAt: T(4), deletedAt: null, changedAt: T(4) })).toBe("updated");
  });

  it("deleted when the soft delete is the latest event", () => {
    expect(classifyChange({ createdAt: T(1), updatedAt: T(2), deletedAt: T(6), changedAt: T(6) })).toBe("deleted");
    // Restored after deletion: the restore update wins.
    expect(classifyChange({ createdAt: T(1), updatedAt: T(8), deletedAt: null, changedAt: T(8) })).toBe("updated");
  });
});

describe("pageChanges polling simulation", () => {
  it("create -> patch -> delete across polls: only new items, no duplicates, stable order", () => {
    // Simulated store: rows keyed by change id, mutated between polls.
    const store = new Map<string, ChangeItem>();
    const poll = (cursor: { at: string; id: string }, limit = 50) => {
      const visible = [...store.values()]
        .filter((row) => row.changedAt > cursor.at || (row.changedAt === cursor.at && row.id > cursor.id))
        .sort((a, b) => (a.changedAt === b.changedAt ? a.id.localeCompare(b.id) : a.changedAt.localeCompare(b.changedAt)))
        .slice(0, limit + 1);
      return pageChanges(visible, limit, cursor);
    };

    let cursor = { at: T(0), id: "" };
    store.set("ticket:a", item("ticket:a", T(1), "created"));
    store.set("ticket:b", item("ticket:b", T(1), "created")); // same instant, id breaks the tie
    let page = poll(cursor);
    expect(page.changes.map((c) => c.id)).toEqual(["ticket:a", "ticket:b"]);
    expect(page.hasMore).toBe(false);
    cursor = decodeChangeCursor(page.nextCursor) as typeof cursor;

    // Nothing new: empty page, cursor echoed back unchanged.
    page = poll(cursor);
    expect(page.changes).toEqual([]);
    expect(decodeChangeCursor(page.nextCursor)).toEqual(cursor);

    // Patch a (status change) and soft-delete b; both reappear once, in order.
    store.set("ticket:a", { ...item("ticket:a", T(3)), status: "done" });
    store.set("ticket:b", item("ticket:b", T(2), "deleted"));
    page = poll(cursor);
    expect(page.changes.map((c) => [c.id, c.action])).toEqual([
      ["ticket:b", "deleted"],
      ["ticket:a", "updated"],
    ]);
    cursor = decodeChangeCursor(page.nextCursor) as typeof cursor;
    expect(poll(cursor).changes).toEqual([]);
  });

  it("hasMore pages through a burst without repeats", () => {
    const rows = Array.from({ length: 7 }, (_, i) => item(`ticket:${i}`, T(i + 1), "created"));
    const seen: string[] = [];
    let cursor = { at: T(0), id: "" };
    for (let guard = 0; guard < 10; guard += 1) {
      const visible = rows
        .filter((row) => row.changedAt > cursor.at || (row.changedAt === cursor.at && row.id > cursor.id))
        .slice(0, 4);
      const page = pageChanges(visible, 3, cursor);
      seen.push(...page.changes.map((c) => c.id));
      cursor = decodeChangeCursor(page.nextCursor) as typeof cursor;
      if (!page.hasMore) break;
    }
    expect(seen).toEqual(rows.map((row) => row.id));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("dedupes repeated ids keeping the latest version", () => {
    const page = pageChanges(
      [item("ticket:a", T(1), "created"), item("ticket:a", T(5))],
      50,
      { at: T(0), id: "" },
    );
    expect(page.changes).toHaveLength(1);
    expect(page.changes[0]?.changedAt).toBe(T(5));
  });
});
