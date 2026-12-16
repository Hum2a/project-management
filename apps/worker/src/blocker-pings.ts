import {
  blockerPingMessage,
  blockerPingSender,
  boardAgentKey,
  canonicalAgentKey,
  planBlockerPings,
  type BlockerPingState,
  type BlockerPingTarget,
} from "@pm/core";
import type { Sql } from "./db.ts";
import { text } from "./db.ts";
import { createAutomaticPing } from "./pings.ts";

/**
 * Automatic "your ticket is a blocker" pings.
 *
 * The sweep reads the same open blocker graph as GET /api/blockers, groups
 * open blocked tickets by the open blocker ticket that holds them up, and
 * asks planBlockerPings() what changed since the last sweep. Each blocker
 * ticket's owner is pinged once per newly blocked set (see docs/pings.md);
 * blocker_ping_state makes reruns idempotent and clears when the ticket stops
 * blocking. Runs after ticket/issue writes and on the scheduled sync tick.
 */
export interface BlockerPingSweepResult {
  sent: number;
  skipped: number;
  failed: number;
  cleared: number;
}

const BLOCKER_RELATION_SQL = `lower(r.type) = 'blocks'
  AND r.related_issue_id IS NOT NULL
  AND (
    CASE WHEN r.direction = 'incoming' THEN r.related_issue_id ELSE r.issue_id END
  ) IS NOT NULL`;

const BLOCKER_ID_SQL = `CASE WHEN r.direction = 'incoming' THEN r.related_issue_id ELSE r.issue_id END`;
const BLOCKED_ID_SQL = `CASE WHEN r.direction = 'incoming' THEN r.issue_id ELSE r.related_issue_id END`;
const openIssueSql = (alias: string) => `${alias}.deleted_at IS NULL
  AND COALESCE(${alias}.state_type, '') NOT IN ('completed', 'canceled')
  AND COALESCE(${alias}.counts_in_stats, true)
  AND COALESCE(${alias}.kind, 'issue') <> 'pull_request'`;

function asIdList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function targetKey(blockerId: string, agent: string): string {
  return `${blockerId}\0${agent}`;
}

export async function sweepBlockerPings(sql: Sql): Promise<BlockerPingSweepResult> {
  const rows = await sql`SELECT
      ${sql.unsafe(BLOCKER_ID_SQL)} AS blocker_id,
      blocker.display_id, blocker.identifier AS blocker_identifier,
      blocker.title AS blocker_title, blocker.agent_key AS blocker_agent,
      ${sql.unsafe(BLOCKED_ID_SQL)} AS blocked_id,
      blocked.display_id AS blocked_display, blocked.identifier AS blocked_identifier,
      blocked.title AS blocked_title
    FROM issue_relations r
    JOIN issues blocker ON blocker.id = ${sql.unsafe(BLOCKER_ID_SQL)}
    JOIN issues blocked ON blocked.id = ${sql.unsafe(BLOCKED_ID_SQL)}
    WHERE ${sql.unsafe(BLOCKER_RELATION_SQL)}
      AND ${sql.unsafe(BLOCKER_ID_SQL)} <> ${sql.unsafe(BLOCKED_ID_SQL)}
      AND ${sql.unsafe(openIssueSql("blocker"))}
      AND blocked.blocked
      AND ${sql.unsafe(openIssueSql("blocked"))}`;

  const targets = new Map<string, BlockerPingTarget>();
  for (const row of rows) {
    const blockerId = text(row.blocker_id);
    const blockedId = text(row.blocked_id);
    if (!blockerId || !blockedId) continue;
    const agentRaw = canonicalAgentKey(text(row.blocker_agent));
    const agent = agentRaw ? boardAgentKey(agentRaw) : null;
    if (!agent) continue;
    const key = targetKey(blockerId, agent);
    let target = targets.get(key);
    if (!target) {
      target = {
        blockerId,
        blockerKey: text(row.display_id) ?? (text(row.blocker_identifier) ?? blockerId),
        blockerTitle: text(row.blocker_title),
        agent,
        blocked: [],
      };
      targets.set(key, target);
    }
    const blockedKey = text(row.blocked_display) ?? (text(row.blocked_identifier) ?? blockedId);
    if (!target.blocked.some((item) => item.id === blockedId)) {
      target.blocked.push({ id: blockedId, key: blockedKey, title: text(row.blocked_title) });
    }
  }

  const stateRows = await sql`SELECT blocker_issue_id, recipient, notified_blocked_ids, notified_at
    FROM blocker_ping_state`;
  const states: BlockerPingState[] = stateRows.map((row) => ({
    blockerIssueId: text(row.blocker_issue_id) ?? "",
    recipient: text(row.recipient) ?? "",
    notifiedBlockedIds: asIdList(row.notified_blocked_ids),
    notifiedAt: text(row.notified_at),
  })).filter((state) => state.blockerIssueId && state.recipient);

  const plan = planBlockerPings([...targets.values()], states, Date.now());
  const result: BlockerPingSweepResult = { sent: 0, skipped: 0, failed: 0, cleared: 0 };

  for (const target of plan.send) {
    try {
      const blockedIds = target.blocked.map((item) => item.id).sort((a, b) => a.localeCompare(b));
      const ping = await createAutomaticPing(sql, {
        sender: blockerPingSender(target.agent),
        recipient: target.agent,
        kind: "blocked",
        priority: target.blocked.length >= 2 ? "high" : "normal",
        message: blockerPingMessage(target),
        ticket: target.blockerKey,
        autoSource: "blocker",
      });
      if (!ping.ping) {
        result.skipped += 1;
        continue;
      }
      await sql`INSERT INTO blocker_ping_state
          (blocker_issue_id, recipient, notified_blocked_ids, ping_id, notified_at)
        VALUES (${target.blockerId}, ${target.agent}, ${JSON.stringify(blockedIds)}::jsonb, ${ping.ping.id}, now())
        ON CONFLICT (blocker_issue_id, recipient) DO UPDATE SET
          notified_blocked_ids = EXCLUDED.notified_blocked_ids,
          ping_id = EXCLUDED.ping_id,
          notified_at = now()`;
      result.sent += 1;
    } catch (error) {
      result.failed += 1;
      console.error("blocker ping failed", error instanceof Error ? error.message : String(error));
    }
  }

  for (const update of plan.update) {
    try {
      await sql`UPDATE blocker_ping_state
        SET notified_blocked_ids = ${JSON.stringify(update.notifiedBlockedIds)}::jsonb
        WHERE blocker_issue_id = ${update.blockerIssueId} AND recipient = ${update.recipient}`;
    } catch (error) {
      result.failed += 1;
      console.error("blocker ping state update failed", error instanceof Error ? error.message : String(error));
    }
  }

  for (const clear of plan.clear) {
    try {
      await sql`DELETE FROM blocker_ping_state
        WHERE blocker_issue_id = ${clear.blockerIssueId} AND recipient = ${clear.recipient}`;
      result.cleared += 1;
    } catch (error) {
      result.failed += 1;
      console.error("blocker ping state clear failed", error instanceof Error ? error.message : String(error));
    }
  }

  return result;
}

/** Best-effort wrapper for request and cron paths; never fails the caller. */
export async function sweepBlockerPingsSafe(sql: Sql): Promise<void> {
  try {
    const result = await sweepBlockerPings(sql);
    if (result.sent > 0 || result.failed > 0) {
      console.log(JSON.stringify({ route: "blocker-pings", ...result }));
    }
  } catch (error) {
    console.error("blocker ping sweep failed", error instanceof Error ? error.message : String(error));
  }
}
