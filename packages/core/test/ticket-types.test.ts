import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ticketTypeCatalog, parseTicketImport, DEFAULT_TICKET_TYPE, TICKET_TYPES, TICKET_TYPE_GROUPS, parseTicketCreate, parseTicketPatch, parseTicketListQuery, parseTicketBulk } from "../src/index.ts";

describe("ticket types", () => {
  it("discovers all valid pairs and rejects mismatches", () => {
    const catalog = ticketTypeCatalog();
    expect(catalog.total).toBe(TICKET_TYPES.length);
    expect(catalog.categories).toHaveLength(TICKET_TYPE_GROUPS.length);
    for (const { id: category, types } of catalog.categories) {
      for (const { id: type } of types) {
        expect(parseTicketCreate({ title: "Test", category, type }, "muse").ok).toBe(true);
      }
    }
    expect(ticketTypeCatalog({ q: "LEAK memory", category: "defects" }).total).toBe(1);
    expect(parseTicketCreate({ title: "Test", category: "testing", type: "memory-leak" }, "muse").ok).toBe(false);
    expect(parseTicketListQuery({ type: "unit-test", category: "security" }).ok).toBe(false);
    expect(parseTicketPatch({ type: "unit-test", category: "testing" }, "muse").ok).toBe(true);
  });

  it("applies defaults per draft, retains explicit overrides and validates the batch envelope", () => {
    const tickets = [{ title: "A", type: "task" }, { title: "B", type: "unit-test", priority: 0, labels: [] }];
    expect(parseTicketImport({ dryRun: true, defaults: { priority: "high", labels: ["cache"] }, tickets }, "muse"))
      .toMatchObject({ ok: true, value: { dryRun: true, drafts: [{ priority: 2, labels: ["cache"] }, { priority: 0, labels: [] }] } });
    for (const input of [{ defaults: { type: "task" } }, { defaults: [] }, { dryRun: "false" }, { dry_run: true }]) {
      expect(parseTicketImport({ tickets, ...input }, "muse").ok).toBe(false);
    }
    const hundred = Array.from({ length: 100 }, (_, i) => ({ type: TICKET_TYPES[i], title: String(i) }));
    const parsed = parseTicketImport({ tickets: hundred }, "muse");
    expect(parsed.ok && parsed.value.drafts.every((draft) => !("error" in draft))).toBe(true);
    expect(parseTicketImport({ tickets: [...hundred, tickets[0]] }, "muse").ok).toBe(false);
  });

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
