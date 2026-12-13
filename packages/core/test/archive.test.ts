import { describe, expect, it } from "vitest";
import { archiveLine, archiveObjectKey, expiredArchiveKeys, parseArchiveLine, restoreAllowed } from "../src/archive.ts";

describe("archive export", () => {
  it("round-trips a row and names the nightly object", () => {
    const line = archiveLine("issues", { id: "1", title: "Search" });
    expect(parseArchiveLine(line)).toEqual({ table: "issues", row: { id: "1", title: "Search" } });
    expect(archiveObjectKey("2026-12-13")).toBe("archive/2026-12-13.jsonl");
  });

  it("drops objects older than 30 days", () => {
    const now = new Date("2026-12-13T00:00:00.000Z");
    expect(expiredArchiveKeys([
      { key: "archive/2026-12-01.jsonl", uploadedAt: "2026-12-01T00:00:00.000Z" },
      { key: "archive/2026-11-01.jsonl", uploadedAt: "2026-11-01T00:00:00.000Z" },
      { key: "other/keep", uploadedAt: "2026-01-01T00:00:00.000Z" },
    ], now)).toEqual(["archive/2026-11-01.jsonl"]);
  });

  it("refuses production and accepts an explicit Neon branch", () => {
    expect(restoreAllowed(undefined, "neon-branch").ok).toBe(false);
    expect(restoreAllowed("postgres://user:secret@ep-prod.us-east-1.aws.neon.tech/neondb", undefined).ok).toBe(false);
    expect(restoreAllowed("postgres://user:secret@ep-prod.us-east-1.aws.neon.tech/neondb", "neon-branch", "ep-prod.us-east-1.aws.neon.tech").ok).toBe(false);
    expect(restoreAllowed("postgres://user:secret@localhost/neondb", "neon-branch").ok).toBe(false);
    expect(restoreAllowed("postgres://user:secret@ep-branch.us-east-1.aws.neon.tech/neondb", "neon-branch", "ep-prod.us-east-1.aws.neon.tech").ok).toBe(true);
  });
});
