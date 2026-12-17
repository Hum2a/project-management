import { OWNER_ACCOUNT, setFallbackAccountForTests } from "../src/account-scope.ts";

// Tests that call database helpers directly (outside a request) act as the
// owner account, which is what every request does with sign-in switched off.
setFallbackAccountForTests(OWNER_ACCOUNT);

// PRJ-763: never silently skip the database suites locally.
if (!process.env.DATABASE_URL) {
  console.warn(
    "\n⚠ DATABASE_URL is not set: Worker integration/isolation tests will SKIP.\n" +
      "  One command local database: npm run db:local, then export the printed DATABASE_URL.\n",
  );
}
