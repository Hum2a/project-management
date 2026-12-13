import { spawn } from "node:child_process";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const routes = ["/", "/agents", "/projects", "/flow", "/activity", "/issues"];

const preview = spawn("npm", ["run", "preview", "-w", "@pm/web", "--", "--host", "127.0.0.1", "--port", "4173"], {
  stdio: "ignore",
  detached: true,
});
preview.unref();

await sleep(4000);

const browser = await chromium.launch();
const context = await browser.newContext();
const page = await context.newPage();
let failed = false;

for (const route of routes) {
  await page.goto(`http://127.0.0.1:4173${route}`, { waitUntil: "domcontentloaded" });
  const results = await new AxeBuilder({ page }).analyze();
  const violations = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  if (violations.length > 0) {
    failed = true;
    console.error(`a11y violations on ${route}:`);
    for (const violation of violations) {
      console.error(`  ${violation.id}: ${violation.description} (${violation.nodes.length} nodes)`);
    }
  }
}

await context.close();
await browser.close();
try {
  process.kill(-preview.pid, "SIGTERM");
} catch {
  /* preview may already exit */
}
process.exit(failed ? 1 : 0);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}