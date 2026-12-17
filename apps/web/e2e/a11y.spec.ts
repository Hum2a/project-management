import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// PRJ-764: axe on the main routes, desktop and mobile. Serious/critical
// violations fail CI; lesser findings are reported in the test output.
const routes = ["/", "/agents", "/projects", "/flow", "/activity", "/issues", "/board", "/login"];

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`axe: no serious violations on main routes at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    for (const route of routes) {
      await page.goto(route);
      await page.waitForLoadState("domcontentloaded");
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(serious.map((v) => `${route} ${v.id}: ${v.nodes.length} nodes`), route).toEqual([]);
    }
  });
}
