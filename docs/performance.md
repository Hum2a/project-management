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

## Overview and project chart payloads (PRJ-608)

Before: opening `/` or `/projects/:id` fetched the full `/api/insights` dataset. A live snapshot on 16 Dec 2026 was 1,863,137 bytes raw (1,175,491 bytes of issues, 550,508 bytes of events, 96,866 bytes of relations) and took about 0.8-2.2 s.

After: `/` uses `GET /api/heatmap` (only daily completion cells and top streaks, with no issues/events/relations arrays), and project pages use `GET /api/projects/:id/insights` (only that project's compact issue fields, milestones and updates). Computing the same slice from the live snapshot, the largest assigned project (216 issues) is about 90 KB raw instead of fetching the whole workspace. `/api/insights` remains unchanged for Analytics and Compare. Re-measure warm p95 against production after deploy; targets are under 100 KB and 300 ms for project charts.
