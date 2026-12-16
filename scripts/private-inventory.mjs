// Deterministic offline demonstration only. No input files, URLs, account
// lookups, environment settings, database connections or output artifacts.
import { planInventory } from "../apps/worker/src/private/inventory.ts";
import { inventoryFixture } from "../apps/worker/test/inventory-fixture.ts";

try {
  const [expected,...extra]=process.argv.slice(2);
  if (extra.length || (expected!==undefined && !/^[a-f0-9]{64}$/.test(expected))) throw Error();
  const {review,pinned,read}=await inventoryFixture(undefined,undefined,undefined,120);
  const {report}=await planInventory(review,pinned,read,expected);
  console.log(JSON.stringify(report));
} catch {
  console.error("Fixture inventory blocked. Check the expected staging checkpoint.");
  process.exitCode=1;
}
