import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ARCHIVE_EXCLUDED_TABLES,
  ARCHIVE_TABLES,
  assertArchiveCoverage,
  exportArchiveLines,
} from "../src/archive.ts";
import { runRetention } from "../src/retention.ts";

describe("archive allow-list (PRJ-721)", () => {
  it("never exports auth, account, token or idempotency tables", () => {
    for (const table of ARCHIVE_TABLES) {
      expect(table).not.toMatch(/^auth_/);
      expect(table).not.toMatch(/^account/);
      expect(table).not.toBe("agent_board_tokens");
      expect(table).not.toBe("idempotency_keys");
    }
    expect(ARCHIVE_EXCLUDED_TABLES).toContain("auth_session");
    expect(ARCHIVE_EXCLUDED_TABLES).toContain("account_members");
    for (const table of ["account_spaces", "space_memberships", "space_project_assignments", "space_service_principals", "space_service_grants", "space_service_credentials", "pm_space_plugin.apikey", "space_plugin_bindings"]) {
      expect(ARCHIVE_EXCLUDED_TABLES).toContain(table);
      expect(ARCHIVE_TABLES).not.toContain(table);
    }
  });

  it("every table created by a migration is allowed or excluded", () => {
    const dir = new URL("../migrations/", import.meta.url);
    const created = new Set<string>();
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".sql")) continue;
      const sql = readFileSync(new URL(file, dir), "utf8");
      for (const match of sql.matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+((?:[a-z_][a-z0-9_]*\.)?[a-z_][a-z0-9_]*)/gi)) {
        created.add(match[1].toLowerCase().replace(/^public\./,""));
      }
    }
    created.add("schema_migrations"); // created by scripts/db-migrate.mjs
    expect(() => assertArchiveCoverage([...created])).not.toThrow();
  });

  it("fails loudly on an unclassified table", () => {
    expect(() => assertArchiveCoverage(["issues", "brand_new_table"])).toThrow(/brand_new_table/);
  });
});

describe("streaming export (PRJ-746)", () => {
  it("pages rows and separates attachment bytes", async () => {
    const pages: Record<string, Record<string, unknown>[][]> = {
      issues: [[{ id: "a" }, { id: "b" }], [{ id: "c" }]],
      ticket_attachments: [[{ id: "projects:attachment:1", filename: "x.png" }]],
    };
    const sql = Object.assign(
      async (strings: TemplateStringsArray) => {
        const text = strings.join("?");
        if (text.includes("information_schema")) {
          return [{ table_name: "issues" }, { table_name: "ticket_attachments" }, { table_name: "auth_session" }];
        }
        if (text.includes("ticket_attachments WHERE data IS NOT NULL")) {
          return [{ id: "projects:attachment:1" }];
        }
        return [];
      },
      {
        query: async (text: string, params: unknown[]) => {
          if (text.includes("data_hex")) return [{ data_hex: "89504e47" }];
          const table = text.includes("ticket_attachments") ? "ticket_attachments" : "issues";
          const offset = Number(params[1]);
          return pages[table][offset / 2] ?? [];
        },
      },
    );
    const lines: string[] = [];
    for await (const line of exportArchiveLines(sql as never, 2)) lines.push(line);
    const parsed = lines.map((line) => JSON.parse(line));
    expect(parsed.map((row) => row.table)).toEqual([
      "issues", "issues", "issues", "ticket_attachments", "ticket_attachment_data",
    ]);
    expect(parsed.at(-1).row.dataBase64).toBe(Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64"));
    expect(lines.join("")).not.toContain("auth_session");
  });
});

describe("retention (PRJ-748)", () => {
  it("prunes operational tables only", async () => {
    const queries: string[] = [];
    const sql = Object.assign(async () => [], {
      query: async (text: string) => {
        queries.push(text);
        return [{ id: 1 }];
      },
    });
    const result = await runRetention(sql as never);
    expect(result.webhookReceipts).toBe(1);
    const joined = queries.join("\n");
    expect(joined).toContain("webhook_receipts");
    expect(joined).toContain("auth_session");
    expect(joined).not.toMatch(/DELETE FROM (issues|comments|issue_events|native_tickets)\b/);
  });
});
