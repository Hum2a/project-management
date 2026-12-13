# Read-path measurements

These numbers are from a local Postgres 16 database, not production Neon. `scripts/explain-reads.mjs` inserted 5,000 synthetic completed issues (`id` like `load:%`) on top of the sample seed, ran `EXPLAIN (ANALYZE)`, then deleted those rows.

| Query | Execution time |
| --- | --- |
| `count(*)` of non-deleted issues | 1.234 ms (bitmap index scan on `issues_agent_completed`) |
| counts grouped by `agent_key` | 2.028 ms (same index, then sort) |
| identifier prefix `ILIKE 'LD-%'` ordered by `updated_at` | 3.394 ms (sequential scan; the btree on `identifier` does not serve `ILIKE`) |
| latest `state_changed` events | 0.033 ms (bitmap index scan on `issue_events_state_lookup`) |

Wall time for each statement, including planning, was 2.8 ms, 3.1 ms, 4.3 ms, and 0.9 ms. That is one sample at this volume, not a p50/p95 from a production-sized archive.

The partial index `issues_agent_completed` is what the count and agent group used. `issue_events_state_lookup` is what the review-history lookup uses. Both are in `apps/worker/migrations/0501_read_indexes.sql`.

Frontend gzip budgets are enforced by `scripts/check-bundle.mjs`: entry chunk under 200 KB, the chart chunk under 160 KB, the galaxy scene under 280 KB, and every other chunk under 80 KB. Charts and the galaxy scene are separate chunks from the entry.
