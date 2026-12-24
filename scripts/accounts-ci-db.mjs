#!/usr/bin/env node
// Account isolation tests against a throwaway loopback Postgres (the CI
// service container), after `npm run db:migrate` and `npm run db:seed`.
// Creates the restricted runtime role `pm_app` (no superuser, no BYPASSRLS,
// owns nothing) with a random one-run password, grants it what the Worker
// needs, then runs apps/worker/test/accounts-isolation.test.ts as that role.
// Refuses any non-loopback host.
//
//   node scripts/accounts-ci-db.mjs postgres://pm:pm@localhost:5432/pm
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import pg from "pg";

const admin = new URL(process.argv[2] ?? process.env.DATABASE_URL ?? "");
if (!["localhost", "127.0.0.1", "[::1]"].includes(admin.hostname)) throw new Error("Loopback Postgres only");
const password = randomBytes(18).toString("hex");

const db = new pg.Client(admin.toString());
await db.connect();
try {
  const exists = (await db.query("SELECT 1 FROM pg_roles WHERE rolname = 'pm_app'")).rowCount;
  await db.query(`${exists ? "ALTER" : "CREATE"} ROLE pm_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${password}'`);
  await db.query("GRANT pm_space_app TO pm_app WITH INHERIT FALSE");
  await db.query("GRANT pm_space_service TO pm_app WITH INHERIT FALSE");
  await db.query("GRANT pm_space_plugin_verifier,pm_space_plugin_reader,pm_space_plugin_issuer TO pm_app WITH INHERIT FALSE");
  // The same grants as the end of migrations/1000_accounts.sql.
  await db.query(`
    GRANT USAGE ON SCHEMA public TO pm_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pm_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pm_app;
    GRANT EXECUTE ON FUNCTION account_for_board_token(text) TO pm_app;
    GRANT EXECUTE ON FUNCTION revoke_tokens_by_creator(text) TO pm_app;
    GRANT EXECUTE ON FUNCTION touch_board_token(text) TO pm_app;
    GRANT EXECUTE ON FUNCTION account_for_mcp_token(text) TO pm_app;
    GRANT EXECUTE ON FUNCTION account_for_mcp_token_v2(text) TO pm_app;
    GRANT EXECUTE ON FUNCTION touch_mcp_token(text) TO pm_app;`);
  await db.query("GRANT EXECUTE ON FUNCTION pm_space_project_allowed(uuid,text,boolean), pm_space_issue_allowed(uuid,text,boolean) TO pm_app");
  await db.query("GRANT EXECUTE ON FUNCTION account_for_space_service_token(text) TO pm_app");
  await db.query("GRANT EXECUTE ON FUNCTION pm_space_manage_service(uuid,uuid,text,text,uuid,text,text,text,integer,integer) TO pm_app");
  await db.query("REVOKE ALL ON public.space_service_credentials,public.space_plugin_bindings FROM pm_app");
  await db.query("GRANT EXECUTE ON FUNCTION public.account_for_space_plugin_key(text,text),public.pm_space_plugin_owner_manage(uuid,uuid,text,text,text,text,integer) TO pm_app");
} finally {
  await db.end();
}

const app = new URL(admin);
app.username = "pm_app";
app.password = password;
const env = { ...process.env, PM_ACCOUNTS_APP_URL: app.toString(), PM_ACCOUNTS_ADMIN_URL: admin.toString() };
const reportFile = new URL("../apps/worker/accounts-isolation-report.json", import.meta.url);
const result = spawnSync(
  "npm",
  ["run", "test", "-w", "@pm/worker", "--", "accounts-isolation", "--testTimeout=15000", "--reporter=default", "--reporter=json", "--outputFile.json=accounts-isolation-report.json"],
  { env, stdio: "inherit", shell: process.platform === "win32" },
);
if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);

// The suite must actually have run against the restricted role, not been skipped.
const report = JSON.parse(readFileSync(reportFile, "utf8"));
rmSync(reportFile, { force: true });
if (report.numPassedTests < 11 || report.numPendingTests > 0) {
  console.error(`Expected the isolation tests to run: ${report.numPassedTests} passed, ${report.numPendingTests} skipped`);
  process.exit(1);
}
console.log(`Account isolation: ${report.numPassedTests} tests passed as pm_app`);
const spaceReportFile = new URL("../apps/worker/private-space-db-report.json", import.meta.url);
const spaceResult = spawnSync(
  "npm",
  ["run", "test", "-w", "@pm/worker", "--", "private-space-db", "--testTimeout=15000", "--reporter=default", "--reporter=json", "--outputFile.json=private-space-db-report.json"],
  { env, stdio: "inherit", shell: process.platform === "win32" },
);
if ((spaceResult.status ?? 1) !== 0) process.exit(spaceResult.status ?? 1);
const spaceReport = JSON.parse(readFileSync(spaceReportFile, "utf8"));
rmSync(spaceReportFile, { force: true });
if (spaceReport.numPassedTests < 2 || spaceReport.numPendingTests > 0) {
  console.error(`Expected the dedicated space database tests to run: ${spaceReport.numPassedTests} passed, ${spaceReport.numPendingTests} skipped`);
  process.exit(1);
}
console.log(`Private spaces: ${spaceReport.numPassedTests} tests passed as pm_space_app`);


const serviceReportFile = new URL("../apps/worker/space-service-db-report.json", import.meta.url);
const serviceResult = spawnSync(
  "npm",
  ["run", "test", "-w", "@pm/worker", "--", "space-service-db", "--testTimeout=15000", "--reporter=default", "--reporter=json", "--outputFile.json=space-service-db-report.json"],
  { env, stdio: "inherit", shell: process.platform === "win32" },
);
if ((serviceResult.status ?? 1) !== 0) process.exit(serviceResult.status ?? 1);
const serviceReport = JSON.parse(readFileSync(serviceReportFile, "utf8"));
rmSync(serviceReportFile, { force: true });
if (serviceReport.numPassedTests < 6 || serviceReport.numPendingTests > 0) {
  console.error(`Expected dedicated service database tests to run: ${serviceReport.numPassedTests} passed, ${serviceReport.numPendingTests} skipped`);
  process.exit(1);
}
console.log(`Private space service: ${serviceReport.numPassedTests} tests passed as pm_space_service`);
