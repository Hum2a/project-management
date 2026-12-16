import { describe, expect, it } from "vitest";
import {
  CI_FIELDSET,
  ISSUE_FIELDSET,
  PENDING_FIELDSET,
  PULL_FIELDSET,
  TICKET_FIELDSET,
  applyFieldset,
  fieldsetEcho,
  matchesUpdatedRange,
  parseFieldset,
  parseUpdatedRange,
} from "../src/fieldsets.ts";
import { issueFilterSql } from "../src/issue-query.ts";
import { parseTicketListQuery } from "../src/tickets.ts";

describe("sparse fieldsets (PRJ-632)", () => {
  it("defaults to no shaping, so full responses are unchanged", () => {
    const parsed = parseFieldset({}, TICKET_FIELDSET);
    expect(parsed).toEqual({ ok: true, value: { fields: null, view: "full" } });
    const items = [{ key: "PRJ-1", body: "long" }];
    expect(applyFieldset(items, parsed.ok ? parsed.value : undefined)).toEqual(items);
    expect(fieldsetEcho(parsed.ok ? parsed.value : undefined)).toEqual({});
    expect(parseFieldset({ view: "full" }, TICKET_FIELDSET)).toMatchObject({ ok: true, value: { fields: null } });
  });

  it("view=compact omits body/relations and keeps identity, state and freshness", () => {
    const parsed = parseFieldset({ view: "compact" }, TICKET_FIELDSET);
    if (!parsed.ok) throw new Error(parsed.error);
    const [ticket] = applyFieldset([{
      key: "PRJ-632", title: "Sparse", body: "x".repeat(5000), agent: "muse",
      status: "in_progress", priority: 2, blocked: false, blockedBy: [{ key: "PRJ-1" }],
      labels: [], origin: "api", originRepo: null, originNumber: null,
      originIdentifier: null, project: null, repo: "Hum2a/project-management",
      createdAt: "2026-12-16T00:00:00Z", updatedAt: "2026-12-16T01:00:00Z", url: "https://x",
      watchers: ["muse"], links: [{ url: "https://y" }],
    }], parsed.value);
    expect(Object.keys(ticket ?? {})).toEqual([...TICKET_FIELDSET.compact]);
    expect(ticket).not.toHaveProperty("body");
    expect(ticket).not.toHaveProperty("blockedBy");
  });

  it("fields= returns exactly the requested fields and wins over compact", () => {
    const parsed = parseFieldset(
      { fields: "key,title,status,agent,priority,updatedAt", view: "compact" },
      TICKET_FIELDSET,
    );
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.value).toEqual({
      view: "compact",
      fields: ["key", "title", "status", "agent", "priority", "updatedAt"],
    });
    const [shaped] = applyFieldset(
      [{ key: "PRJ-1", title: "T", status: "todo", agent: "muse", priority: 3, updatedAt: "u", body: "b" }],
      parsed.value,
    );
    expect(shaped).toEqual({ key: "PRJ-1", title: "T", status: "todo", agent: "muse", priority: 3, updatedAt: "u" });
  });

  it("resolves aliases, dedupes and trims", () => {
    const parsed = parseFieldset({ fields: " key , agent, agentKey, status " }, ISSUE_FIELDSET);
    expect(parsed).toMatchObject({ ok: true, value: { fields: ["identifier", "agentKey", "stateName"] } });
  });

  it("rejects unknown fields and views with the valid names listed", () => {
    const bad = parseFieldset({ fields: "key,body" }, ISSUE_FIELDSET);
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.status).toBe(400);
      expect(bad.error).toContain('unknown field "body"');
      expect(bad.error).toContain("identifier");
      expect(bad.error).toContain("key (=identifier)");
    }
    expect(parseFieldset({ fields: "key,,title" }, TICKET_FIELDSET)).toMatchObject({ ok: false, status: 400 });
    expect(parseFieldset({ view: "tiny" }, TICKET_FIELDSET)).toMatchObject({ ok: false, status: 400 });
    // body is valid on tickets/pending, where the list actually carries it.
    expect(parseFieldset({ fields: "body" }, TICKET_FIELDSET).ok).toBe(true);
    expect(parseFieldset({ fields: "body" }, PENDING_FIELDSET).ok).toBe(true);
    expect(parseFieldset({ fields: "body" }, PULL_FIELDSET).ok).toBe(false);
    expect(parseFieldset({ fields: "sha" }, CI_FIELDSET).ok).toBe(true);
  });

  it("compact sets never carry the large fields", () => {
    for (const spec of [TICKET_FIELDSET, ISSUE_FIELDSET, PENDING_FIELDSET, PULL_FIELDSET, CI_FIELDSET]) {
      for (const large of ["body", "description", "raw"]) expect(spec.compact).not.toContain(large);
      for (const field of spec.compact) expect(spec.valid).toContain(field);
    }
  });

  it("compact payloads are substantially smaller on realistic rows", () => {
    const tickets = Array.from({ length: 50 }, (_, index) => ({
      key: `PRJ-${index}`, title: `Ticket ${index}`, body: "detail ".repeat(400),
      agent: "muse", status: "todo", priority: 3, blocked: false, labels: ["api"],
      origin: "api", originRepo: null, originNumber: null, originIdentifier: null,
      project: { id: "p", name: "Projects", slug: "projects" }, repo: "Hum2a/project-management",
      createdAt: "2026-12-16T00:00:00Z", updatedAt: "2026-12-16T01:00:00Z",
      url: "https://projects.humza.website/issues/PRJ-1",
      blockedBy: [], blocks: [], related: [], children: [], duplicates: [],
      links: [], watchers: ["muse", "grok"], creatorAgent: "muse",
    }));
    const parsed = parseFieldset({ view: "compact" }, TICKET_FIELDSET);
    if (!parsed.ok) throw new Error(parsed.error);
    const fullBytes = JSON.stringify(tickets).length;
    const compactBytes = JSON.stringify(applyFieldset(tickets, parsed.value)).length;
    expect(compactBytes).toBeLessThan(fullBytes / 4);
  });
});

describe("updatedSince / updatedBefore (PRJ-632)", () => {
  it("normalises dates and naive datetimes to UTC instants", () => {
    expect(parseUpdatedRange({ updatedSince: "2026-12-16" }))
      .toEqual({ ok: true, value: { updatedSince: "2026-12-16T00:00:00.000Z", updatedBefore: null } });
    expect(parseUpdatedRange({ updatedSince: "2026-12-16T09:30:00" }))
      .toMatchObject({ ok: true, value: { updatedSince: "2026-12-16T09:30:00.000Z" } });
    expect(parseUpdatedRange({ updatedSince: "2026-12-16T09:30:00+01:00" }))
      .toMatchObject({ ok: true, value: { updatedSince: "2026-12-16T08:30:00.000Z" } });
    expect(parseUpdatedRange({})).toEqual({ ok: true, value: { updatedSince: null, updatedBefore: null } });
  });

  it("rejects garbage, rollover dates and empty windows", () => {
    for (const input of [
      { updatedSince: "yesterday" },
      { updatedSince: "2026-02-31" },
      { updatedBefore: "2026-12-16T25:00:00Z" },
      { updatedSince: "2026-12-16T10:00:00Z", updatedBefore: "2026-12-16T10:00:00Z" },
      { updatedSince: "2026-12-17", updatedBefore: "2026-12-16" },
    ]) {
      expect(parseUpdatedRange(input), JSON.stringify(input)).toMatchObject({ ok: false, status: 400 });
    }
  });

  it("since is inclusive, before is exclusive, null never matches a window", () => {
    const range = { updatedSince: "2026-12-16T09:00:00.000Z", updatedBefore: "2026-12-16T10:00:00.000Z" };
    expect(matchesUpdatedRange("2026-12-16T09:00:00.000Z", range)).toBe(true);
    expect(matchesUpdatedRange("2026-12-16T08:59:59.999Z", range)).toBe(false);
    expect(matchesUpdatedRange("2026-12-16T09:59:59.999Z", range)).toBe(true);
    expect(matchesUpdatedRange("2026-12-16T10:00:00.000Z", range)).toBe(false);
    expect(matchesUpdatedRange(null, range)).toBe(false);
    expect(matchesUpdatedRange(null, { updatedSince: null, updatedBefore: null })).toBe(true);
  });

  it("ticket list query carries the normalised window and rejects bad input", () => {
    expect(parseTicketListQuery({ updatedSince: "2026-12-16T09:00:00Z" }))
      .toMatchObject({ ok: true, value: { updatedSince: "2026-12-16T09:00:00.000Z", updatedBefore: null } });
    expect(parseTicketListQuery({ updatedSince: "soon" })).toMatchObject({ ok: false, status: 400 });
  });

  it("issue filter SQL bounds updated_at and keeps deleted rows hidden by default", () => {
    const windowed = issueFilterSql({
      updatedSince: "2026-12-16T09:00:00.000Z",
      updatedBefore: "2026-12-16T10:00:00.000Z",
    });
    expect(windowed.whereSql).toContain("i.updated_at >=");
    expect(windowed.whereSql).toContain("i.updated_at <");
    expect(windowed.whereSql).toContain("i.deleted_at IS NULL");
    expect(windowed.params).toContain("2026-12-16T09:00:00.000Z");
    expect(windowed.params).toContain("2026-12-16T10:00:00.000Z");
    // Ordering is untouched: newest first, id tie-break.
    expect(windowed.orderSql).toContain("i.updated_at DESC NULLS LAST, i.id ASC");

    const withDeleted = issueFilterSql({ updatedSince: "2026-12-16T09:00:00.000Z", deleted: "show" });
    expect(withDeleted.whereSql).not.toContain("i.deleted_at IS NULL");
    expect(withDeleted.whereSql).toContain("i.updated_at >=");

    const plain = issueFilterSql({});
    expect(plain.whereSql).not.toContain("i.updated_at >=");
  });
});
