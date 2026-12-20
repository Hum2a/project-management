export type HealthStatus = "green" | "amber" | "red" | "unknown";
export interface HealthCheck {
  id: string; name: string; group: string; description: string; status: HealthStatus;
  summary: string; detail: Record<string, unknown>; error: string | null;
  latencyMs: number | null; checkedAt: string | null; lastSuccessAt: string | null;
}
export interface HealthSummary { total: number; green: number; amber: number; red: number; unknown: number }
export interface HealthHistoryRow { checkId: string; status: string; summary: string; error: string | null; latencyMs: number; checkedAt: string | null; runId: string }
export interface HealthChecksResponse { generatedAt: string; summary: HealthSummary; checks: HealthCheck[]; history: HealthHistoryRow[] }
export interface HealthRunResponse { runId: string; ranAt: string; persisted: boolean; summary: HealthSummary; checks: HealthCheck[] }

export function groupHealthChecks(checks: HealthCheck[]): { group: string; checks: HealthCheck[] }[] {
  const groups = new Map<string, HealthCheck[]>();
  for (const check of checks) groups.set(check.group, [...(groups.get(check.group) ?? []), check]);
  return [...groups.entries()].map(([group, rows]) => ({ group, checks: rows }));
}
export function filterHealthChecks(checks: HealthCheck[], status: HealthStatus | "all", query: string): HealthCheck[] {
  const q = query.trim().toLowerCase();
  return checks.filter((c) => (status === "all" || c.status === status) &&
    (!q || [c.id, c.name, c.group, c.summary, c.description].join(" ").toLowerCase().includes(q)));
}
export function mergeHealthRun(current: HealthChecksResponse, run: HealthRunResponse): HealthChecksResponse {
  const fresh = new Map(run.checks.map((c) => [c.id, c]));
  const checks = current.checks.map((c) => fresh.get(c.id) ?? c);
  for (const check of run.checks) if (!checks.some((c) => c.id === check.id)) checks.push(check);
  const summary = { total: checks.length, green: 0, amber: 0, red: 0, unknown: 0 };
  for (const check of checks) summary[check.status] += 1;
  const history = [...run.checks.map((c) => ({ checkId: c.id, status: c.status, summary: c.summary, error: c.error, latencyMs: c.latencyMs ?? 0, checkedAt: c.checkedAt, runId: run.runId })), ...current.history].slice(0, 200);
  return { generatedAt: run.ranAt, summary, checks, history };
}
