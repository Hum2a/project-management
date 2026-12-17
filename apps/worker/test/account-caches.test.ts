import { describe, expect, it } from "vitest";
import { withAccount, OWNER_ACCOUNT } from "../src/account-scope.ts";
import { blockersReport } from "../src/read.ts";

const OTHER_ACCOUNT = "00000000-0000-4000-8000-000000000002";

function countingSql() {
  let calls = 0;
  const sql = Object.assign(
    () => {
      calls += 1;
      return Promise.resolve([] as Record<string, unknown>[]);
    },
    { unsafe: (value: string) => value },
  );
  return { sql: sql as never, calls: () => calls };
}

describe("in-memory report caches", () => {
  it("never hands one account another account's blockers report", async () => {
    const filter = { agent: "cache-test", project: null };
    const owner = countingSql();
    await withAccount(OWNER_ACCOUNT, () => blockersReport(owner.sql, filter));
    const other = countingSql();
    await withAccount(OTHER_ACCOUNT, () => blockersReport(other.sql, filter));
    expect(other.calls()).toBeGreaterThan(0);

    const again = countingSql();
    await withAccount(OTHER_ACCOUNT, () => blockersReport(again.sql, filter));
    expect(again.calls()).toBe(0);
  });
});
