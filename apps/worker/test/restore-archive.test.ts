import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { archiveLine, parseArchiveLine, restoreAllowed } from "@pm/core";

const rootDir = fileURLToPath(new URL("../../..", import.meta.url));
const restoreScript = join(rootDir, "apps/worker/scripts/restore-archive.ts");
const migrateScript = join(rootDir, "scripts/db-migrate.mjs");

describe("archive restore guardrails (PRJ-745)", () => {
  it("refuses production host and missing RESTORE_TARGET", () => {
    expect(restoreAllowed("postgres://u:p@ep-prod.neon.tech/db", "neon-branch", "ep-prod.neon.tech").ok).toBe(false);
    expect(restoreAllowed("postgres://u:p@ep-branch.neon.tech/db", undefined, "ep-prod.neon.tech").ok).toBe(false);
    expect(restoreAllowed("postgres://u:p@ep-branch.neon.tech/db", "neon-branch", "ep-prod.neon.tech").ok).toBe(true);
  });

  it("round-trips archive JSONL lines including attachment byte payloads", () => {
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
    const line1 = archiveLine("projects", { id: "projects:project:demo", name: "demo", slug: "demo" });
    const line2 = archiveLine("ticket_attachment_data", { id: "projects:attachment:1", dataBase64: pngBase64 });
    expect(parseArchiveLine(line1)).toEqual({
      table: "projects",
      row: { id: "projects:project:demo", name: "demo", slug: "demo" },
    });
    expect(parseArchiveLine(line2)).toEqual({
      table: "ticket_attachment_data",
      row: { id: "projects:attachment:1", dataBase64: pngBase64 },
    });
  });
});

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("archive restore rehearsal against Postgres (PRJ-745)", () => {
  it("rehearses restoring JSONL archive + attachment bytes onto a fresh database", async () => {
    const baseUrl = new URL(process.env.DATABASE_URL!);
    const rehearsalDb = `pm_restore_rehearsal_${Date.now()}`;
    const adminClient = new pg.Client({ connectionString: baseUrl.toString() });
    await adminClient.connect();
    const tmp = mkdtempSync(join(tmpdir(), "pm-restore-"));
    try {
      await adminClient.query(`CREATE DATABASE "${rehearsalDb}"`);
      const targetUrl = new URL(baseUrl.toString());
      targetUrl.pathname = `/${rehearsalDb}`;

      execFileSync(process.execPath, [migrateScript], {
        cwd: rootDir,
        env: { ...process.env, DATABASE_URL: targetUrl.toString() },
        stdio: "pipe",
      });

      const ownerAccount = "00000000-0000-4000-8000-000000000001";
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const archivePath = join(tmp, "rehearsal.jsonl");
      const lines = [
        archiveLine("projects", {
          id: "projects:project:rehearsal",
          account_id: ownerAccount,
          name: "rehearsal",
          slug: "rehearsal",
          state: "started",
          raw: JSON.stringify({}),
        }),
        archiveLine("ticket_attachments", {
          id: "projects:attachment:rehearsal-1",
          account_id: ownerAccount,
          issue_id: "projects:PRJ-1",
          ticket_number: 1,
          filename: "sample.png",
          content_type: "image/png",
          size_bytes: pngBytes.length,
          sha256: "deadbeef",
          data: { $bytes: "" },
          uploader_agent: "antigravity",
        }),
        archiveLine("ticket_attachment_data", {
          id: "projects:attachment:rehearsal-1",
          dataBase64: pngBytes.toString("base64"),
        }),
        archiveLine("issue_events", {
          id: 4321,
          account_id: ownerAccount,
          issue_id: "projects:PRJ-1",
          event_type: "created",
          occurred_at: "2026-12-24T00:00:00.000Z",
          source: "projects",
          external_id: "rehearsal-event",
          payload: { key: "PRJ-1" },
        }),
      ];
      writeFileSync(archivePath, `${lines.join("\n")}\n`, "utf8");

      const out = execFileSync(
        process.execPath,
        ["--experimental-strip-types", restoreScript, archivePath],
        {
          cwd: rootDir,
          env: {
            ...process.env,
            DATABASE_URL: targetUrl.toString(),
            RESTORE_TARGET: "local-rehearsal",
            PRODUCTION_DATABASE_HOST: "ep-production.aws.neon.tech",
          },
          encoding: "utf8",
        },
      );
      expect(out).toContain("restored 4 rows");

      const verify = new pg.Client({ connectionString: targetUrl.toString() });
      await verify.connect();
      try {
        const proj = await verify.query("SELECT id, name FROM projects WHERE id = $1", ["projects:project:rehearsal"]);
        expect(proj.rows).toHaveLength(1);
        const att = await verify.query("SELECT encode(data, 'hex') AS hex FROM ticket_attachments WHERE id = $1", [
          "projects:attachment:rehearsal-1",
        ]);
        expect(att.rows[0]?.hex).toBe(pngBytes.toString("hex"));
        const event = await verify.query("SELECT payload, raw FROM issue_events WHERE external_id = 'rehearsal-event'");
        expect(event.rows[0]?.raw).toEqual({ key: "PRJ-1" });
        expect(event.rows[0]?.payload).toEqual({ key: "PRJ-1" });
        const next = await verify.query(`INSERT INTO issue_events (account_id, event_type, occurred_at, source, external_id)
          VALUES ($1, 'created', now(), 'projects', 'after-restore') RETURNING id::int AS id`, [ownerAccount]);
        expect(next.rows[0]?.id).toBe(4322);
      } finally {
        await verify.end();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
      await adminClient.query(`DROP DATABASE IF EXISTS "${rehearsalDb}" WITH (FORCE)`).catch(() => {});
      await adminClient.end();
    }
  });
});
