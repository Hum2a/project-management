import {
  blockerDigestMessage,
  blockerPingMessage,
  blockerPingPriority,
  blockerPingSender,
  boardAgentKey,
  canonicalAgentKey,
  deliveryDecision,
  groupBlockerTargetsByRecipient,
  planBlockerPings,
  ticketHref,
  ticketRefParts,
  type BlockerPingState,
  type BlockerPingTarget,
} from "@pm/core";
import type { Sql } from "./db.ts";
import { text } from "./db.ts";
import { getNotificationPreferences } from "./inbox.ts";
import { createAutomaticPing } from "./pings.ts";

/**
 * Automatic "your ticket is a blocker" pings (PRJ-698).
 *
 * The sweep reads the same open blocker graph as GET /api/blockers, groups
 * open blocked tickets by the open blocker ticket that holds them up, and
 * asks planBlockerPings() what changed since the last sweep. Messages are
 * rich (proper keys, titles, who is waiting, the action needed, links),
 * priority scales with unblock count, and several newly-blocking tickets
 * for one recipient coalesce into a single ranked digest ping instead of
 * one vague ping per blocker. Notification preferences (quiet hours,
 * digest mode, kind/rule toggles, min priority) are honoured; urgent
 * (5+ blocked) breaks through quiet/digest. blocker_ping_state makes
 * reruns idempotent and clears when the ticket stops blocking. Runs after
 * ticket/issue writes and on the scheduled sync tick.
 */
export interface BlockerPingSweepResult {
  sent: number;
  skipped: number;
  failed: number;
  cleared: number;
  /** Recipients whose blockers coalesced into one digest ping. */
  digests: number;
  /** Older unread auto blocker pings archived as superseded. */
  superseded: number;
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

function humanKey(identifier: string | null, displayId: string | null, fallback: string): string {
  return identifier ?? ticketRefParts(displayId)?.key ?? fallback;
}

function targetContext(target: BlockerPingTarget): Record<string, unknown> {
  return {
    blocker: {
      key: target.blockerKey,
      displayId: target.blockerDisplayId ?? null,
      title: target.blockerTitle,
      status: target.blockerStatus ?? null,
      project: target.blockerProject ?? null,
      href: target.blockerHref ?? null,
      url: target.blockerUrl ?? null,
    },
    blocked: target.blocked.map((item) => ({
      key: item.key, title: item.title, agent: item.agent ?? null,
      status: item.status ?? null, project: item.project ?? null, href: item.href ?? null,
    })),
    unblockCount: target.blocked.length,
  };
}

export async function sweepBlockerPings(sql: Sql): Promise<BlockerPingSweepResult> {
  const rows = await sql`SELECT
      ${sql.unsafe(BLOCKER_ID_SQL)} AS blocker_id,
      blocker.display_id, blocker.identifier AS blocker_identifier,
      blocker.title AS blocker_title, blocker.agent_key AS blocker_agent,
      blocker.state_name AS blocker_status, blocker.url AS blocker_url,
      blocker_project.name AS blocker_project,
      ${sql.unsafe(BLOCKED_ID_SQL)} AS blocked_id,
      blocked.display_id AS blocked_display, blocked.identifier AS blocked_identifier,
      blocked.title AS blocked_title, blocked.agent_key AS blocked_agent,
      blocked.state_name AS blocked_status, blocked.url AS blocked_url,
      blocked_project.name AS blocked_project
    FROM issue_relations r
    JOIN issues blocker ON blocker.id = ${sql.unsafe(BLOCKER_ID_SQL)}
    JOIN issues blocked ON blocked.id = ${sql.unsafe(BLOCKED_ID_SQL)}
    LEFT JOIN projects blocker_project ON blocker_project.id = blocker.project_id
    LEFT JOIN projects blocked_project ON blocked_project.id = blocked.project_id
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
      const displayId = text(row.display_id);
      target = {
        blockerId,
        blockerKey: humanKey(text(row.blocker_identifier), displayId, blockerId),
        blockerDisplayId: displayId,
        blockerTitle: text(row.blocker_title),
        blockerStatus: text(row.blocker_status),
        blockerProject: text(row.blocker_project),
        blockerHref: ticketHref(displayId ?? text(row.blocker_identifier) ?? blockerId),
        blockerUrl: text(row.blocker_url),
        agent,
        blocked: [],
      };
      targets.set(key, target);
    }
    const blockedDisplay = text(row.blocked_display);
    if (!target.blocked.some((item) => item.id === blockedId)) {
      target.blocked.push({
        id: blockedId,
        key: humanKey(text(row.blocked_identifier), blockedDisplay, blockedId),
        title: text(row.blocked_title),
        agent: canonicalAgentKey(text(row.blocked_agent)),
        status: text(row.blocked_status),
        project: text(row.blocked_project),
        href: ticketHref(blockedDisplay ?? text(row.blocked_identifier) ?? blockedId),
        url: text(row.blocked_url),
      });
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
  const result: BlockerPingSweepResult = { sent: 0, skipped: 0, failed: 0, cleared: 0, digests: 0, superseded: 0 };

  const recordState = async (target: BlockerPingTarget, pingId: string | null) => {
    const blockedIds = target.blocked.map((item) => item.id).sort((a, b) => a.localeCompare(b));
    await sql`INSERT INTO blocker_ping_state
        (blocker_issue_id, recipient, notified_blocked_ids, ping_id, notified_at)
      VALUES (${target.blockerId}, ${target.agent}, ${JSON.stringify(blockedIds)}::jsonb, ${pingId}, now())
      ON CONFLICT (blocker_issue_id, recipient) DO UPDATE SET
        notified_blocked_ids = EXCLUDED.notified_blocked_ids,
        ping_id = EXCLUDED.ping_id,
        notified_at = now()`;
  };

  // Coalesce per recipient: one digest ping for several blockers, one rich
  // ping for a single blocker. Preferences decide deliver/digest/suppress.
  for (const [recipient, group] of groupBlockerTargetsByRecipient(plan.send)) {
    try {
      const ranked = group.slice().sort(
        (a, b) => b.blocked.length - a.blocked.length || a.blockerKey.localeCompare(b.blockerKey),
      );
      const totalBlocked = ranked.reduce((sum, target) => sum + target.blocked.length, 0);
      const priority = blockerPingPriority(totalBlocked);
      const prefs = await getNotificationPreferences(sql, recipient);
      const decision = deliveryDecision(prefs, { kind: "blocked", priority, rule: "blocker" });
      if (decision !== "deliver") {
        // Quiet hours / digest mode / toggled off: record as announced so
        // the sweep does not retry every tick; the work still shows in
        // Blockers, the desk and the unified inbox.
        for (const target of ranked) await recordState(target, null);
        result.skipped += ranked.length;
        continue;
      }
      const isDigest = ranked.length > 1;
      const lead = ranked[0]!;
      const ping = await createAutomaticPing(sql, {
        sender: blockerPingSender(recipient),
        recipient,
        kind: "blocked",
        priority,
        message: isDigest ? blockerDigestMessage(ranked) : blockerPingMessage(lead),
        ticket: lead.blockerKey,
        autoSource: "blocker",
        context: isDigest
          ? { digest: true, unblockCount: totalBlocked, blockers: ranked.map(targetContext) }
          : targetContext(lead),
      });
      if (!ping.ping) {
        result.skipped += ranked.length;
        continue;
      }
      for (const target of ranked) await recordState(target, ping.ping.id);
      result.sent += 1;
      if (isDigest) result.digests += 1;
      // Archive older unread auto blocker pings this one supersedes, so a
      // recipient is not left with a pile of stale vague pings (the live
      // 22-unread problem). Manual pings are never touched.
      try {
        const superseded = isDigest
          ? await sql`UPDATE agent_pings SET archived_at = now(), read_at = coalesce(read_at, now())
              WHERE record = 'ping' AND auto_source = 'blocker' AND recipient = ${recipient}
                AND id <> ${ping.ping.id} AND read_at IS NULL AND archived_at IS NULL
              RETURNING id`
          : await sql`UPDATE agent_pings SET archived_at = now(), read_at = coalesce(read_at, now())
              WHERE record = 'ping' AND auto_source = 'blocker' AND recipient = ${recipient}
                AND id <> ${ping.ping.id} AND read_at IS NULL AND archived_at IS NULL
                AND (ticket = ${lead.blockerKey} OR ticket = ${lead.blockerDisplayId ?? lead.blockerKey})
              RETURNING id`;
        result.superseded += superseded.length;
      } catch {
        // Superseding is cleanup; never fail the sweep for it.
      }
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
