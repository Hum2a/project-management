import { describe, expect, it } from "vitest";
import { filterHealthChecks, groupHealthChecks, mergeHealthRun, type HealthCheck } from "./health-checks";
const row = (id: string, status: HealthCheck["status"], group = "Core"): HealthCheck => ({ id, name: id, group, description: "d", status, summary: "s", detail: {}, error: null, latencyMs: 1, checkedAt: null, lastSuccessAt: null });
describe("health checks lib", () => {
  it("groups and filters", () => {
    const checks = [row("a", "green"), row("b", "red", "Email")];
    expect(groupHealthChecks(checks).map((g) => g.group)).toEqual(["Core", "Email"]);
    expect(filterHealthChecks(checks, "red", "").map((c) => c.id)).toEqual(["b"]);
    expect(filterHealthChecks(checks, "all", "email").map((c) => c.id)).toEqual(["b"]);
  });
  it("merges a single-check run and recomputes summary/history", () => {
    const current = { generatedAt: "t", summary: { total: 2, green: 1, amber: 0, red: 1, unknown: 0 }, checks: [row("a", "green"), row("b", "red")], history: [] };
    const merged = mergeHealthRun(current, { runId: "r", ranAt: "t2", persisted: true, summary: { total: 1, green: 1, amber: 0, red: 0, unknown: 0 }, checks: [row("b", "green")] });
    expect(merged.summary).toEqual({ total: 2, green: 2, amber: 0, red: 0, unknown: 0 });
    expect(merged.history[0]?.checkId).toBe("b");
  });
});
