import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { SPACE_FUNCTION_CONTRACT, SPACE_POLICY_CONTRACT, SPACE_SERVICE_FUNCTION_CONTRACT, SPACE_MANAGEMENT_CONTRACT } from "../src/accounts/space-isolation-contract.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { databaseEnforcesIsolation, databaseIsolationState, ownerModeIsSafe, resetIsolationCheckForTests } from "../src/accounts/session.ts";
import * as database from "../src/db.ts";
import type { Env } from "../src/env.ts";

const env = { DATABASE_URL: "postgres://local/fixture" } as Env;
const safe = [{ bypass: false, migrated: true, protected: true }];
const unsafe = [{ bypass: false, migrated: true, protected: false }];

describe("database isolation guard", () => {
  const query = vi.fn();
  beforeEach(() => {
    resetIsolationCheckForTests();
    query.mockReset();
    vi.useFakeTimers();
    vi.spyOn(database, "getSystemSql").mockReturnValue(query as unknown as database.Sql);
  });
  afterEach(() => {
    resetIsolationCheckForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("checks the exact staged function bodies against the reviewed migration", () => {
    const migration = readFileSync(new URL("../migrations/1024_private_space_runtime.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const bodies = new Map(Array.from(migration.matchAll(/CREATE OR REPLACE FUNCTION public\.(pm_space_[a-z_]+)\([\s\S]*? AS \$\$([\s\S]*?)\$\$;/g), m => [m[1], m[2]]));
    expect(bodies.size).toBe(SPACE_FUNCTION_CONTRACT.length);
    for (const entry of SPACE_FUNCTION_CONTRACT) {
      const name = entry.signature.split("(")[0]!.split(".")[1]!;
      expect(createHash("md5").update(bodies.get(name)!).digest("hex"), name).toBe(entry.body_md5);
    }
    expect(SPACE_POLICY_CONTRACT.map(e => e.table_name).sort()).toEqual([
      ...Array.from(migration.matchAll(/CREATE POLICY pm_space_boundary ON public\.([a-z_]+)/g), m => m[1]),
      ...Array.from(readFileSync(new URL("../migrations/1029_private_space_comments.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n").matchAll(/CREATE POLICY pm_space_boundary ON public\.([a-z_]+)/g), m => m[1]),
      ...Array.from(readFileSync(new URL("../migrations/1031_private_space_relations.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n").matchAll(/CREATE POLICY pm_space_boundary ON public\.([a-z_]+)/g), m => m[1]),
    ].sort());
  });

  it("binds the exact four service definer bodies to migration 1025", () => {
    const migration = readFileSync(new URL("../migrations/1025_private_space_service_reads.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const bodies = new Map(Array.from(migration.matchAll(/CREATE OR REPLACE FUNCTION public\.([a-z_]+)\([\s\S]*? AS \$\$([\s\S]*?)\$\$;/g), m => [m[1], m[2]]));
    expect(bodies.size).toBe(SPACE_SERVICE_FUNCTION_CONTRACT.length);
    for (const entry of SPACE_SERVICE_FUNCTION_CONTRACT) {
      const name = entry.signature.split("(")[0]!.split(".")[1]!;
      expect(createHash("md5").update(bodies.get(name)!).digest("hex"), name).toBe(entry.body_md5);
    }
  });

  it("binds the exact owner management definer body to migration 1026", () => {
    const migration=readFileSync(new URL("../migrations/1026_private_space_service_management.sql",import.meta.url),"utf8").replace(/\r\n/g,"\n");
    const source=migration.match(/CREATE OR REPLACE FUNCTION public\.pm_space_manage_service\([\s\S]*? AS \$\$([\s\S]*?)\$\$;/)?.[1];
    expect(source).toBeTruthy();
    expect(createHash("md5").update(source!).digest("hex")).toBe(SPACE_MANAGEMENT_CONTRACT.body_md5);
  });

  it("coalesces checks but never retains a positive result indefinitely", async () => {
    query.mockResolvedValueOnce(safe).mockResolvedValueOnce(unsafe);
    const first = databaseEnforcesIsolation(env);
    expect(databaseEnforcesIsolation(env)).toBe(first);
    expect(await first).toBe(true);
    vi.advanceTimersByTime(59_999);
    expect(await databaseEnforcesIsolation(env)).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(await databaseEnforcesIsolation(env)).toBe(false);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("does not reuse a positive result for a different database binding", async () => {
    query.mockResolvedValueOnce(safe).mockResolvedValueOnce(unsafe);
    expect(await databaseEnforcesIsolation(env)).toBe(true);
    expect(await databaseEnforcesIsolation({ ...env, DATABASE_URL: "postgres://local/other" })).toBe(false);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("fails closed on missing results and catalog errors, then retries", async () => {
    query.mockRejectedValueOnce(new Error("catalog unavailable")).mockResolvedValueOnce([]).mockResolvedValueOnce(safe);
    expect(await databaseEnforcesIsolation(env)).toBe(false);
    expect(await databaseEnforcesIsolation(env)).toBe(false);
    expect(query).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5_000);
    expect(await databaseEnforcesIsolation(env)).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(await databaseEnforcesIsolation(env)).toBe(true);
  });

  it("tells an unreachable database apart from a failed check, and denies both", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    query.mockRejectedValueOnce(new Error("fetch failed")).mockResolvedValueOnce(unsafe).mockResolvedValueOnce(safe);
    expect(await databaseIsolationState(env)).toBe("unavailable");
    expect(await databaseEnforcesIsolation(env)).toBe(false);
    expect(query).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5_000);
    expect(await databaseIsolationState(env)).toBe("not_enforced");
    expect(await databaseEnforcesIsolation(env)).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(await databaseIsolationState(env)).toBe("enforced");
    expect(await databaseEnforcesIsolation(env)).toBe(true);
  });

  it("still reports catalog and permission errors as an isolation problem", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const code of ["42P01", "42501", "0A000", "3F000"]) {
      query.mockRejectedValueOnce(Object.assign(new Error("fixture"), { code }));
      expect(await databaseIsolationState(env)).toBe("not_enforced");
      expect(await databaseEnforcesIsolation(env)).toBe(false);
      vi.advanceTimersByTime(5_000);
    }
    query.mockRejectedValueOnce(Object.assign(new Error("quota exceeded"), { code: "" }));
    expect(await databaseIsolationState(env)).toBe("unavailable");
  });

  it("does not cache the permissive sign-in-off fallback or accept an ambiguous result", async () => {
    query.mockResolvedValueOnce(unsafe).mockResolvedValueOnce([{ others: false }]).mockResolvedValueOnce([{ others: true }]).mockResolvedValueOnce([]);
    expect(await ownerModeIsSafe(env)).toBe(true);
    expect(await ownerModeIsSafe(env)).toBe(false);
    expect(await ownerModeIsSafe(env)).toBe(false);
    expect(query).toHaveBeenCalledTimes(4);
  });
});
