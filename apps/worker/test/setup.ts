import { OWNER_ACCOUNT, setFallbackAccountForTests } from "../src/account-scope.ts";

// Tests that call database helpers directly (outside a request) act as the
// owner account, which is what every request does with sign-in switched off.
setFallbackAccountForTests(OWNER_ACCOUNT);
