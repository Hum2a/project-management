#!/usr/bin/env node
// One-command local database (PRJ-763): starts Postgres (docker compose),
// migrates, seeds, creates the restricted pm_app role, and prints the URLs
// to export so Worker integration tests run instead of silently skipping.
import { spawnSync } from "node:child_process";

const adminUrl = "postgres://pm:pm@localhost:5432/pm";
function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", env: { ...process.env, ...env } });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
run("docker", ["compose", "up", "-d", "--wait", "postgres"]);
run("npm", ["run", "db:migrate"], { DATABASE_URL: adminUrl });
run("npm", ["run", "db:seed"], { DATABASE_URL: adminUrl });
run("node", ["scripts/accounts-ci-db.mjs", adminUrl]);
console.log(`
Local database ready. Export these, then npm test runs the DB suites:
  export DATABASE_URL=${adminUrl}
Account isolation suite (restricted pm_app role):
  node scripts/accounts-ci-db.mjs ${adminUrl}`);
