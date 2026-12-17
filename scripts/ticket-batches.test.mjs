import { strict as assert } from "node:assert";
import { test } from "node:test";
import { planTicketBatches } from "./ticket-batches.mjs";

const limits = { maxTickets: 100, maxBytes: 256_000 };

test("preserves order and shared fields across batches", () => {
  const tickets = Array.from({ length: 275 }, (_, i) => ({ title: String(i), type: i % 2 ? "bug" : "feature" }));
  const defaults = { agent: "dot" };
  const batches = planTicketBatches({ tickets, defaults, dryRun: true }, limits);
  assert.deepEqual(batches.map((batch) => batch.tickets.length), [100, 100, 75]);
  assert.deepEqual(batches.flatMap((batch) => batch.tickets), tickets);
  assert.ok(batches.every((batch) => batch.dryRun && batch.defaults === defaults));
  assert.throws(() => planTicketBatches({ tickets }, limits, 101));
});

test("counts encoded JSON bytes including shared defaults, delimiters and non-ASCII titles", () => {
  const row = { title: "é🚀", type: "bug" };
  const body = { defaults: { labels: ["日本語"] }, tickets: [row, row] };
  const maxBytes = Buffer.byteLength(JSON.stringify(body));
  assert.equal(planTicketBatches(body, { ...limits, maxBytes }).length, 1);
  assert.equal(planTicketBatches(body, { ...limits, maxBytes: maxBytes - 1 }).length, 2);
  assert.throws(() => planTicketBatches({ tickets: [row, { title: "🚀".repeat(200) }] }, { ...limits, maxBytes }), /#1/);
});
