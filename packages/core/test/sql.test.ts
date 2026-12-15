import { describe, expect, it } from "vitest";
import { statementsFor, ticketLinkIdRepair, ticketLinkRetarget } from "../src/sql.ts";
import { emptyChangeSet } from "../src/types.ts";

describe("batched upserts", () => {
  it("deduplicates rows by primary key and keeps the last copy", () => {
    const change = emptyChangeSet();
    change.teams.push(
      { id: "team-1", key: "OLD", name: "First", raw: { pass: 1 } },
      { id: "team-1", key: "LAB", name: "Sample", raw: { pass: 2 } },
      { id: "team-2", key: "OPS", name: "Ops", raw: {} },
    );
    change.users.push(
      { id: "user-1", name: "Earlier", displayName: "Earlier", email: "old@example.test", active: true, raw: {} },
      { id: "user-1", name: "Later", displayName: "Later", email: "new@example.test", active: false, raw: { pass: 2 } },
    );
    change.events.push(
      {
        issueId: "issue-1",
        eventType: "created",
        occurredAt: "2026-01-01T00:00:00.000Z",
        actorId: null,
        actorName: null,
        source: "linear",
        externalId: "evt-1",
        payload: { pass: 1 },
      },
      {
        issueId: "issue-1",
        eventType: "updated",
        occurredAt: "2026-01-02T00:00:00.000Z",
        actorId: null,
        actorName: null,
        source: "linear",
        externalId: "evt-1",
        payload: { pass: 2 },
      },
    );
    change.githubPending.push(
      {
        repo: "Hum2a/project-management",
        number: 4,
        title: "First",
        url: "https://example.test/4",
        state: "open",
        updatedAt: null,
        syncedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        repo: "Hum2a/project-management",
        number: 4,
        title: "Last",
        url: "https://example.test/4",
        state: "closed",
        updatedAt: null,
        syncedAt: "2026-01-02T00:00:00.000Z",
      },
    );

    const statements = statementsFor(change);
    const rowsOf = (table: string) => {
      const statement = statements.find((item) => item.text.includes(`INSERT INTO ${table}`));
      expect(statement).toBeTruthy();
      return JSON.parse(String(statement?.params[0])) as Array<Record<string, unknown>>;
    };

    const teams = rowsOf("teams");
    expect(teams.map((row) => row.id)).toEqual(["team-1", "team-2"]);
    expect(teams[0]?.name).toBe("Sample");
    expect(teams[0]?.key).toBe("LAB");

    const users = rowsOf("users");
    expect(users).toHaveLength(1);
    expect(users[0]?.name).toBe("Later");
    expect(users[0]?.email).toBe("new@example.test");

    const events = rowsOf("issue_events");
    expect(events).toHaveLength(1);
    expect(events[0]?.event_type).toBe("updated");

    const github = rowsOf("github_pending_issues");
    expect(github).toHaveLength(1);
    expect(github[0]?.title).toBe("Last");
    expect(github[0]?.state).toBe("closed");
  });

  it("retargets display-id links only when the unique key would not collide", () => {
    const change = emptyChangeSet();
    change.ticketLinks.push({
      id: "github:Hum2a/project-management#175|linear:MUD-134|references|pr_body",
      fromTicket: "github:Hum2a/project-management#175",
      toTicket: "linear:MUD-134",
      linkType: "references",
      detectedBy: "pr_body",
      confidence: 1,
      manual: false,
      suppressed: false,
    });
    const statements = statementsFor(change);
    const update = statements.find((statement) => statement.text.includes("UPDATE ticket_links"));
    const remove = statements.find((statement) => statement.text.includes("DELETE FROM ticket_links"));
    expect(update?.text).toContain("NOT EXISTS");
    expect(update?.text).toContain("jsonb_array_elements_text");
    expect(remove?.text).toContain("EXISTS");
    expect(statements.some((statement) => statement.text.includes("l.to_ticket = i.display_id OR l.to_ticket = i.id"))).toBe(false);
    expect(String(update?.params[0])).toContain("linear:MUD-134");
  });

  it("canonicalises the link id when retargeting so re-sync cannot hit ticket_links_pkey", () => {
    const [remove, update] = ticketLinkRetarget(["from|linear:MUD-134|references|pr_body"]);
    expect(remove?.text).toContain("DELETE FROM ticket_links");
    // id encodes the tuple; it must move with to_ticket or the next sync
    // regenerates the display-id id against a different tuple and the pkey
    // conflict aborts the whole changeset (PRJ-604).
    expect(update?.text).toContain("id = l.from_ticket || '|' || i.id");
    expect(update?.text).toContain("other.id = l.from_ticket");
  });

  it("repairs stale retargeted ids before inserting links, and guards the insert on the pkey", () => {
    const change = emptyChangeSet();
    change.ticketLinks.push({
      id: "from|linear:MUD-134|references|pr_body",
      fromTicket: "from",
      toTicket: "linear:MUD-134",
      linkType: "references",
      detectedBy: "pr_body",
      confidence: 1,
      manual: false,
      suppressed: false,
    });
    const statements = statementsFor(change);
    const insertAt = statements.findIndex((statement) => statement.text.includes("INSERT INTO ticket_links"));
    const repairAt = statements.findIndex((statement) => statement.text.includes("SET id = l.from_ticket"));
    const dedupeAt = statements.findIndex(
      (statement) => statement.text.includes("DELETE FROM ticket_links") && statement.text.includes("l.id <>"),
    );
    expect(insertAt).toBeGreaterThan(-1);
    expect(dedupeAt).toBeGreaterThan(-1);
    expect(repairAt).toBeGreaterThan(dedupeAt);
    expect(repairAt).toBeLessThan(insertAt);
    // Even if a stale row slips past repair, the insert skips pkey collisions
    // instead of aborting the sync.
    expect(statements[insertAt]?.text).toContain("existing.id = x.id");
    expect(statements[insertAt]?.text).toContain("IS DISTINCT FROM");
    expect(ticketLinkIdRepair([])).toEqual([]);
  });
});
