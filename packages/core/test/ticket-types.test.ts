import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_TICKET_TYPE, TICKET_TYPES, TICKET_TYPE_GROUPS, parseTicketCreate, parseTicketPatch, parseTicketListQuery, parseTicketBulk } from "../src/index.ts";

describe("ticket types", () => {
  it("keeps stable unique IDs aligned with the database constraint", () => {
    const ids = TICKET_TYPE_GROUPS.flatMap(({ items }) => items.map(({ id }) => id));
    expect(ids).toEqual(TICKET_TYPES);
    const migration = readFileSync(new URL("../../../apps/worker/migrations/0908_ticket_types.sql", import.meta.url), "utf8");
    expect(migration).toContain(`NOT NULL DEFAULT '${DEFAULT_TICKET_TYPE}'`);
    const allowed = migration.split("ticket_type IN (")[1]!.split("))")[0]!;
    expect([...allowed.matchAll(/'([^']+)'/g)].map((match) => match[1])).toEqual(ids);
    for (const type of ids) {
      expect(type).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(parseTicketCreate({ title: "Example", type }, "muse")).toMatchObject({ ok: true, value: { type } });
    }
  });

  it("rejects omitted, unknown and cleared types but allows unrelated edits", () => {
    expect(parseTicketCreate({ title: "Example" }, "muse")).toMatchObject({ ok: false, status: 400 });
    for (const type of [null, "", " ", "unknown-id", 1, ["bug"], {}]) {
      expect(parseTicketCreate({ title: "Example", type }, "muse")).toMatchObject({ ok: false, status: 400 });
      expect(parseTicketPatch({ type }, "muse")).toMatchObject({ ok: false, status: 400 });
    }
    expect(parseTicketPatch({ title: "Rename" }, "muse")).toEqual({ ok: true, value: { title: "Rename" } });
    expect(parseTicketBulk({ keys: ["PRJ-1"], patch: { type: "bug" } }, "muse")).toMatchObject({ ok: true });
    expect(parseTicketListQuery({ type: "unknown-id" })).toMatchObject({ ok: false, status: 400 });
    expect(parseTicketListQuery({ type: "memory-leak" })).toMatchObject({ ok: true, value: { type: "memory-leak" } });
  });
});

