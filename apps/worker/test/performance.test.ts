import { expect, it } from "vitest";
import worker from "../src/index.ts";
import { db, enabled, loopback } from "./seeded-database.ts";

// Medians from the first clean seed, in milliseconds. See docs/performance.md.
const budgets = [
  { path: "/api/overview", baseline: 11, limit: 250, field: "totals" },
  { path: "/api/meta", baseline: 4, limit: 150, field: "projects" },
  { path: "/api/tickets?limit=50", baseline: 3, limit: 150, field: "tickets" },
  { path: "/api/pending", baseline: 1, limit: 150, field: "issues" },
  { path: "/api/insights", baseline: 3, limit: 150, field: "issues" },
  { path: "/api/search?q=projects", baseline: 4, limit: 150, field: "issues" },
];

function withinBudget(samples: number[], limit: number) {
  const median = [...samples].sort((a, b) => a - b)[2]!;
  return { median, pass: median < limit };
}

it("rejects nonlocal targets and sustained slowness but tolerates a scheduling spike", () => {
  expect(loopback("postgres://pm:pm@localhost:5432/pm")).toBe(true);
  expect(loopback("postgres://db.invalid/pm")).toBe(false);
  expect(loopback("postgres://127.0.0.1/pm?host=db.invalid")).toBe(false);
  expect(withinBudget([1, 800, 3, 2, 4], 150)).toEqual({ median: 3, pass: true });
  expect(withinBudget([300, 1, 150, 2, 220], 150).pass).toBe(false);
});

it.skipIf(!enabled)("checks six seeded read budgets through Worker.fetch", async () => {
  for (const {path, baseline, limit, field} of budgets) {
    const samples: number[] = [];
    for (let n = 0; n < 6; n++) {
      const request = new Request("http://localhost" + path);
      const start = performance.now();
      const response = await worker.fetch(request, { DATABASE_URL: db } as never);
      const body = await response.json();
      const elapsed = performance.now() - start;
      expect(response.status, path).toBe(200);
      if (path === "/api/overview") expect(body.totals.created).toBeGreaterThan(0);
      else expect(Array.isArray(body[field]), path).toBe(true);
      if (path === "/api/meta") expect(body.projects).toContainEqual(expect.objectContaining({id:"sample:project:atlas"}));
      if (n > 0) samples.push(elapsed);
    }
    const {median, pass} = withinBudget(samples, limit);
    process.stdout.write(`${path} baseline=${baseline}ms median=${median.toFixed(1)}ms limit=<${limit}ms samples=${samples.map(Math.round).join(",")}ms\n`);
    expect.soft(pass, path + " median " + median.toFixed(1) + "ms exceeded budget").toBe(true);
  }
}, 30_000);
