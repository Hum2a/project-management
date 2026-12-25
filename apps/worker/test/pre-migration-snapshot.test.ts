import { mkdtempSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error root .mjs script has no declaration file
import { parseDatabaseUrl, pgDumpMajor, runPreMigrationSnapshot, serverMajor } from "../../../scripts/pre-migration-snapshot.mjs";

const databaseUrl = "postgres://owner:super-secret-password@db.example.test:6543/prod?sslmode=require";

function fakeDeps(overrides: Record<string, unknown> = {}) {
  const calls: { command: string; args: string[]; env?: Record<string, string> }[] = [];
  const logs: string[] = [];
  let installed = false;
  const deps = {
    platform: "linux",
    env: {
      DATABASE_URL: databaseUrl,
      GITHUB_SHA: "abcdef123456",
      CLOUDFLARE_API_TOKEN: "cf-token",
      CLOUDFLARE_ACCOUNT_ID: "cf-account",
    },
    now: () => new Date("2026-12-24T22:00:00.000Z"),
    probeServerMajor: async () => 18,
    readFile: async () => 'VERSION_CODENAME="noble"\n',
    fetchText: async () => "PGDG-KEY",
    mkdtemp: (prefix: string) => mkdtempSync(path.join(tmpdir(), "pm-snapshot-test-")),
    run: async (command: string, args: string[], options?: { env?: Record<string, string> }) => {
      calls.push({ command, args, env: options?.env });
      if (command === "pg_dump" && args[0] === "--version") return { ok: true, stdout: "pg_dump (PostgreSQL) 16.16\n", stderr: "" };
      if (command === "/usr/lib/postgresql/18/bin/pg_dump" && args[0] === "--version") {
        return installed ? { ok: true, stdout: "pg_dump (PostgreSQL) 18.7\n", stderr: "" } : { ok: false, stdout: "", stderr: "not found" };
      }
      if (command === "sudo" && args[0] === "apt-get" && args[1] === "install") {
        installed = true;
        return { ok: true, stdout: "", stderr: "" };
      }
      if (command === "sudo") return { ok: true, stdout: "", stderr: "" };
      if (command === "/usr/lib/postgresql/18/bin/pg_dump" && args.includes("--file")) {
        const file = args[args.indexOf("--file") + 1]!;
        writeFileSync(file, "PGDMP-fake-archive");
        return { ok: true, stdout: "", stderr: "" };
      }
      if (command === "/usr/lib/postgresql/18/bin/pg_restore" && args[0] === "--list") {
        return { ok: true, stdout: ";\n1; 0 0 TABLE public probe owner\n2; 0 0 TABLE DATA public probe owner\n", stderr: "" };
      }
      if (command === "npx") return { ok: true, stdout: "", stderr: "" };
      return { ok: false, stdout: "", stderr: "unexpected command" };
    },
    log: (_line: string) => undefined,
    ...overrides,
  };
  return { deps, calls, logs };
}

describe("pre-migration snapshot (#354)", () => {
  it("parses connection details into pg env vars without exposing them in arguments", () => {
    const env = parseDatabaseUrl(databaseUrl);
    expect(env).toMatchObject({
      PGHOST: "db.example.test", PGPORT: "6543", PGUSER: "owner", PGPASSWORD: "super-secret-password", PGDATABASE: "prod", PGSSLMODE: "require",
    });
    expect(serverMajor("180007")).toBe(18);
    expect(pgDumpMajor("pg_dump (PostgreSQL) 18.7")).toBe(18);
  });

  it("installs the matching PostgreSQL client, dumps with env secrets, verifies readback and uploads", async () => {
    const { deps, calls, logs } = fakeDeps();
    const result = await runPreMigrationSnapshot({ deps });
    expect(result).toMatchObject({ status: "uploaded", major: 18, entries: 2, exitCode: 0 });
    expect(result.key).toBe("pre-migration/pre-deploy-20261224T220000Z-abcdef1.dump");
    expect(calls.some((call) => call.command === "sudo" && call.args.includes("postgresql-client-18"))).toBe(true);
    const dump = calls.find((call) => call.command === "/usr/lib/postgresql/18/bin/pg_dump" && call.args.includes("--file"));
    expect(dump?.env).toMatchObject({ PGHOST: "db.example.test", PGPASSWORD: "super-secret-password", PGDATABASE: "prod" });
    expect(dump?.args.join(" ")).not.toContain("super-secret-password");
    expect(dump?.args.join(" ")).not.toContain(databaseUrl);
    const upload = calls.find((call) => call.command === "npx");
    expect(upload?.args).toEqual([
      "wrangler", "r2", "object", "put", "project-management-archive/pre-migration/pre-deploy-20261224T220000Z-abcdef1.dump",
      "--file", expect.stringContaining("pre-deploy-20261224T220000Z.dump"), "--remote",
    ]);
    expect(logs.join("\n")).not.toContain("super-secret-password");
  });

  it("dumps webhook payload and AI cache schema without their rows", async () => {
    const { deps, calls } = fakeDeps();
    await runPreMigrationSnapshot({ deps });
    const dump = calls.find((call) => call.args.includes("--file") && call.command.endsWith("pg_dump"));
    expect(dump?.args).toContain("--exclude-table-data=public.webhook_receipts");
    expect(dump?.args).toContain("--exclude-table-data=public.ai_cache");
  });

  it("skips the dump only when it knows no migration is pending", async () => {
    const none = fakeDeps({ pendingMigrations: async () => 0 });
    expect(await runPreMigrationSnapshot({ deps: none.deps })).toMatchObject({ status: "no_migrations", exitCode: 0 });
    expect(none.calls).toHaveLength(0);
    const some = fakeDeps({ pendingMigrations: async () => 1 });
    expect(await runPreMigrationSnapshot({ deps: some.deps })).toMatchObject({ status: "uploaded" });
    const unknown = fakeDeps({ pendingMigrations: async () => { throw new Error("no table"); } });
    expect(await runPreMigrationSnapshot({ deps: unknown.deps })).toMatchObject({ status: "uploaded" });
    const verify = fakeDeps({ pendingMigrations: async () => 0 });
    expect(await runPreMigrationSnapshot({ deps: verify.deps, verify: true })).toMatchObject({ status: "verified" });
  });

  it("verifies the archive in --verify mode without uploading", async () => {
    const { deps, calls } = fakeDeps();
    const result = await runPreMigrationSnapshot({ deps, verify: true });
    expect(result).toMatchObject({ status: "verified", major: 18, entries: 2, exitCode: 0 });
    expect(calls.some((call) => call.command === "npx")).toBe(false);
  });

  it("warns and continues with atomic migrations when the client, dump or upload fails", async () => {
    const lines: string[] = [];
    const log = (line: string) => lines.push(line);
    const missing = fakeDeps({ platform: "darwin" });
    const missingRun = missing.deps.run;
    missing.deps.run = async (command: string, args: string[], options?: { env?: Record<string, string> }) => {
      if (command === "pg_dump" || command.startsWith("/usr/lib/postgresql/")) return { ok: false, stdout: "", stderr: "not found" };
      return missingRun(command, args, options);
    };
    expect(await runPreMigrationSnapshot({ deps: missing.deps, log })).toMatchObject({ status: "client_unavailable", exitCode: 0 });
    expect(lines.join("\n")).toContain("::warning::");

    lines.length = 0;
    const failedDump = fakeDeps();
    const failingRun = failedDump.deps.run;
    failedDump.deps.run = async (command: string, args: string[], options?: { env?: Record<string, string> }) => {
      if (command === "/usr/lib/postgresql/18/bin/pg_dump" && args.includes("--file")) {
        return { ok: false, stdout: "", stderr: `could not connect to ${databaseUrl} password super-secret-password` };
      }
      return failingRun(command, args, options);
    };
    expect(await runPreMigrationSnapshot({ deps: failedDump.deps, log })).toMatchObject({ status: "dump_failed", exitCode: 0 });
    expect(lines.join("\n")).toContain("[redacted]");
    expect(lines.join("\n")).not.toContain("super-secret-password");
    expect(lines.join("\n")).not.toContain("owner:super");

    const uploadFailed = fakeDeps();
    const uploadRun = uploadFailed.deps.run;
    uploadFailed.deps.run = async (command: string, args: string[], options?: { env?: Record<string, string> }) => {
      if (command === "npx") return { ok: false, stdout: "", stderr: "R2 unavailable" };
      return uploadRun(command, args, options);
    };
    expect(await runPreMigrationSnapshot({ deps: uploadFailed.deps, log })).toMatchObject({ status: "upload_failed", exitCode: 0 });
    expect(lines.join("\n")).toContain("Could not upload");
  });

  it("uses a Neon branch when configured and fails the job if branch creation fails", async () => {
    const { deps } = fakeDeps({
      env: { NEON_API_KEY: "neon-key", NEON_PROJECT_ID: "project-id" },
      fetch: async () => ({ status: 201 }),
    });
    expect(await runPreMigrationSnapshot({ deps })).toMatchObject({ status: "neon_branch", exitCode: 0 });
    const failed = fakeDeps({
      env: { NEON_API_KEY: "neon-key", NEON_PROJECT_ID: "project-id" },
      fetch: async () => ({ status: 500 }),
    });
    expect(await runPreMigrationSnapshot({ deps: failed.deps })).toMatchObject({ status: "neon_failed", exitCode: 1 });
  });

  it("leaves no temporary archive behind after a successful run", async () => {
    const { deps, calls } = fakeDeps();
    const result = await runPreMigrationSnapshot({ deps });
    const dump = calls.find((call) => call.args.includes("--file"));
    const file = dump?.args[dump.args.indexOf("--file") + 1];
    expect(file).toBeTruthy();
    expect(existsSync(file!)).toBe(false);
    expect(result.status).toBe("uploaded");
  });
});
