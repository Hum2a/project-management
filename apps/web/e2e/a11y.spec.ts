import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// PRJ-764: axe on the main routes, desktop and mobile. Serious/critical
// violations fail CI; lesser findings are reported in the test output.
const routes = ["/", "/swarm", "/agents", "/projects", "/flow", "/activity", "/issues", "/board", "/content", "/content/CNT-1", "/content/accounts", "/content/library", "/content/library/ASSET-1", "/content/characters", "/content/characters/CHAR-1", "/content/library/ASSET-3/takes", "/content/archive", "/login"];

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`axe: no serious violations on main routes at ${viewport.width}px`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize(viewport);
    const found: string[] = [];
    for (const route of routes) {
      await page.goto(route);
      await page.waitForLoadState("domcontentloaded");
      const results = await new AxeBuilder({ page }).analyze();
      for (const v of results.violations.filter((x) => x.impact === "serious" || x.impact === "critical")) {
        found.push(`${route} ${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(" | ")}`);
      }
    }
    expect(found).toEqual([]);
  });
}
