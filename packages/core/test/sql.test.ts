import { describe, expect, it } from "vitest";
import { statementsFor } from "../src/sql.ts";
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
});
