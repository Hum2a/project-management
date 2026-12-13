import { agentKeysMatching, canonicalAgentKey, canonicalAgentSql, rollingAverage, type ResolvedScope } from "@pm/core";
import { day, num, text, type Sql } from "./db.ts";

function assertColumn(column: string): string {
  if (!/^[a-z_]+(\.[a-z_]+)?$/.test(column)) throw new Error("invalid column");
  return column;
}

function assertIso(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) throw new Error("invalid instant");
  return value;
}

export function timeSql(column: string, scope: ResolvedScope): string {
  const name = assertColumn(column);
  const parts = ["TRUE"];
  if (scope.from) parts.push(`${name} >= '${assertIso(scope.from)}'::timestamptz`);
  if (scope.to) parts.push(`${name} < '${assertIso(scope.to)}'::timestamptz`);
  return parts.join(" AND ");
}

export function agentSql(column: string, agent: string | null): string {
  const name = assertColumn(column);
  if (!agent) return "TRUE";
  const keys = agentKeysMatching(agent).filter((key) => /^[a-z0-9_-]+$/.test(key));
  if (keys.length === 0) return "FALSE";
  return `lower(${name}) IN (${keys.map((key) => `'${key}'`).join(", ")})`;
}

export async function velocity(sql: Sql, scope: ResolvedScope, unit: "issues" | "points") {
  const zone = scope.timeZone;
  if (!/^[A-Za-z0-9_+\-/]{1,64}$/.test(zone)) throw new Error("invalid zone");
  const key = canonicalAgentSql("agent_key");
  const rows = await sql.query(
    `SELECT to_char(date_trunc('week', completed_at AT TIME ZONE '${zone}'), 'YYYY-MM-DD') AS week,
        ${key} AS agent_key,
        count(*)::int AS issues,
        coalesce(sum(estimate), 0)::int AS points,
        count(*) FILTER (WHERE estimate IS NULL)::int AS unestimated
     FROM issues
     WHERE deleted_at IS NULL AND state_type = 'completed' AND completed_at IS NOT NULL
       AND ${timeSql("completed_at", scope)}
       AND ${agentSql("agent_key", scope.agent)}
     GROUP BY 1, 2
     ORDER BY 1, 2`,
    [],
  );
  const agents = new Set<string>();
  const grid = new Map<string, Map<string, number>>();
  let unestimated = 0;
  for (const row of rows) {
    const weekKey = day(row.week) ?? "";
    const agent = canonicalAgentKey(String(row.agent_key)) ?? String(row.agent_key);
    agents.add(agent);
    const values = grid.get(weekKey) ?? new Map<string, number>();
    values.set(agent, (values.get(agent) ?? 0) + (unit === "points" ? num(row.points) : num(row.issues)));
    grid.set(weekKey, values);
    unestimated += num(row.unestimated);
  }
  const weeks = [...grid.keys()].sort();
  const agentList = [...agents].sort();
  const totals = weeks.map((weekKey) => agentList.reduce((sum, agent) => sum + (grid.get(weekKey)?.get(agent) ?? 0), 0));
  const rolling = rollingAverage(totals, 4);
  return {
    unit,
    timeZone: scope.timeZone,
    agents: agentList,
    unestimated: unit === "points" ? unestimated : 0,
    series: weeks.map((weekKey, index) => {
      const point: Record<string, string | number | null> = {
        week: weekKey,
        total: totals[index] ?? 0,
        rolling: rolling[index] ?? null,
      };
      for (const agent of agentList) point[agent] = grid.get(weekKey)?.get(agent) ?? 0;
      return point;
    }),
  };
}

export async function cycleTime(sql: Sql, scope: ResolvedScope) {
  const zone = scope.timeZone;
  if (!/^[A-Za-z0-9_+\-/]{1,64}$/.test(zone)) throw new Error("invalid zone");
  const where = `deleted_at IS NULL AND state_type = 'completed' AND completed_at IS NOT NULL
    AND ${timeSql("completed_at", scope)} AND ${agentSql("agent_key", scope.agent)}`;
  const weeks = await sql.query(
    `SELECT to_char(date_trunc('week', completed_at AT TIME ZONE '${zone}'), 'YYYY-MM-DD') AS week,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (completed_at - picked_up_at)) * 1000)
          FILTER (WHERE picked_up_at IS NOT NULL AND completed_at >= picked_up_at) AS cycle_p50,
        percentile_cont(0.85) WITHIN GROUP (ORDER BY extract(epoch FROM (completed_at - picked_up_at)) * 1000)
          FILTER (WHERE picked_up_at IS NOT NULL AND completed_at >= picked_up_at) AS cycle_p85,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM (completed_at - picked_up_at)) * 1000)
          FILTER (WHERE picked_up_at IS NOT NULL AND completed_at >= picked_up_at) AS cycle_p95,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (completed_at - created_at)) * 1000)
          FILTER (WHERE created_at IS NOT NULL AND completed_at >= created_at) AS lead_p50,
        percentile_cont(0.85) WITHIN GROUP (ORDER BY extract(epoch FROM (completed_at - created_at)) * 1000)
          FILTER (WHERE created_at IS NOT NULL AND completed_at >= created_at) AS lead_p85,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM (completed_at - created_at)) * 1000)
          FILTER (WHERE created_at IS NOT NULL AND completed_at >= created_at) AS lead_p95,
        count(*) FILTER (WHERE picked_up_at IS NULL)::int AS missing_pickup
     FROM issues
     WHERE ${where}
     GROUP BY 1
     ORDER BY 1`,
    [],
  );
  const points = await sql.query(
    `SELECT id, identifier, completed_at,
        extract(epoch FROM (completed_at - picked_up_at)) * 1000 AS cycle_ms
     FROM issues
     WHERE ${where} AND picked_up_at IS NOT NULL AND completed_at >= picked_up_at
     ORDER BY completed_at ASC
     LIMIT 400`,
    [],
  );
  return {
    timeZone: scope.timeZone,
    missingPickup: weeks.reduce((sum, row) => sum + num(row.missing_pickup), 0),
    weeks: weeks.map((row) => ({
      week: day(row.week) ?? "",
      cycleP50: finite(row.cycle_p50),
      cycleP85: finite(row.cycle_p85),
      cycleP95: finite(row.cycle_p95),
      leadP50: finite(row.lead_p50),
      leadP85: finite(row.lead_p85),
      leadP95: finite(row.lead_p95),
    })),
    points: points.map((row) => ({
      id: String(row.id),
      identifier: text(row.identifier),
      completedAt: text(row.completed_at),
      cycleMs: num(row.cycle_ms),
    })),
    note: "Cycle time runs from pickup to completion. Issues with no pickup time are excluded from cycle time and counted separately. Lead time runs from creation to completion.",
  };
}

function finite(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
