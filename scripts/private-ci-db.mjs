#!/usr/bin/env node
// Runs the private v2 database tests against a throwaway loopback Postgres,
// such as the CI service container. Creates a fresh database and the three
// NOLOGIN-in-production roles with random, one-run passwords, applies every
// apps/worker/private-db/*.sql file in order as the operator, then runs
// `npm run test -w @pm/worker -- private`. Refuses any non-loopback host.
//
//   node scripts/private-ci-db.mjs postgres://pm:pm@localhost:5432/pm
import { readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import pg from "pg";

const admin = new URL(process.argv[2] ?? process.env.PM_PRIVATE_CI_ADMIN ?? "");
if (!["localhost", "127.0.0.1"].includes(admin.hostname)) throw new Error("Loopback Postgres only");
const database = "pm_private_ci_" + process.pid;
const at = (user, password, db = database) => {
  const url = new URL(admin);
  url.username = user; url.password = password; url.pathname = "/" + db;
  return url.toString();
};
const env = { ...process.env };
const setup = new pg.Client(admin.toString());
await setup.connect();
try {
  await setup.query(`create database ${database}`);
  for (const role of ["runtime", "import", "job"]) {
    const password = crypto.randomUUID();
    await setup.query(`drop role if exists pm_${role}`).catch(() => undefined);
    await setup.query(`create role pm_${role} login password '${password}'`);
    env["PM_TEST_" + role.toUpperCase()] = at("pm_" + role, password);
  }
} finally { await setup.end(); }
env.PM_TEST_OPERATOR = at(decodeURIComponent(admin.username), decodeURIComponent(admin.password));

const db = new pg.Client(env.PM_TEST_OPERATOR);
await db.connect();
try {
  await db.query("begin");
  const files = readdirSync("apps/worker/private-db").filter((file) => /^\d{3}-.+\.sql$/.test(file)).sort();
  for (const file of files) await db.query(readFileSync("apps/worker/private-db/" + file, "utf8"));
  await db.query("commit");
  console.log("Applied " + files.join(", "));
} finally { await db.end(); }

const result = spawnSync("npm", ["run", "test", "-w", "@pm/worker", "--", "private", "--no-file-parallelism"],
  { env, stdio: "inherit", shell: process.platform === "win32" });
process.exit(result.status ?? 1);
