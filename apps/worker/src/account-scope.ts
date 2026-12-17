import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Which account the current request (or job) acts for.
 *
 * Every database query the Worker sends runs inside a transaction that first
 * sets `app.account` to this value (see db.ts and pg.ts). Postgres row-level
 * security then shows and accepts only that account's rows, so a query that
 * forgets a filter still cannot reach another account.
 *
 * There is no default in production: a query outside a scope throws.
 */

/** Every row that existed before accounts belongs to the owner's account. */
export const OWNER_ACCOUNT = "00000000-0000-4000-8000-000000000001";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const storage = new AsyncLocalStorage<string>();
let fallback: string | null = null;

export function withAccount<T>(account: string, run: () => T): T {
  if (!UUID.test(account)) throw new Error("invalid account id");
  return storage.run(account, run);
}

export function currentAccount(): string {
  const account = storage.getStore() ?? fallback;
  if (!account) throw new Error("database query outside an account scope");
  return account;
}

export function hasAccountScope(): boolean {
  return storage.getStore() !== undefined;
}

/** Test harness only: lets unit tests call query helpers directly. */
export function setFallbackAccountForTests(account: string | null): void {
  fallback = account;
}
