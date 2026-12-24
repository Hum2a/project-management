import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { databaseEnforcesIsolation, ownerModeIsSafe, resetIsolationCheckForTests } from "../src/accounts/session.ts";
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

  it("does not cache the permissive sign-in-off fallback or accept an ambiguous result", async () => {
    query.mockResolvedValueOnce(unsafe).mockResolvedValueOnce([{ others: false }]).mockResolvedValueOnce([{ others: true }]).mockResolvedValueOnce([]);
    expect(await ownerModeIsSafe(env)).toBe(true);
    expect(await ownerModeIsSafe(env)).toBe(false);
    expect(await ownerModeIsSafe(env)).toBe(false);
    expect(query).toHaveBeenCalledTimes(4);
  });
});
