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

## Seeded regression checks (PRJ-636)

Use Node 22.12+ and a **disposable loopback PostgreSQL database**. Set
`DATABASE_URL` to its local connection URL in the test shell. Do not reuse a
development archive or a shared database. The seed writes synthetic rows.
From the repository root, with the Playwright Chromium browser installed, run

```sh
npm ci
npm run db:migrate
npm run db:seed
npm run test -w @pm/worker -- performance.test.ts
npm run build
npm run test:e2e -w @pm/web -- route-contract fixture-contract
```

The existing Worker and Playwright suites pick up these files automatically.
The timing test skips without a loopback PostgreSQL URL, with URL options, or
when NODE_ENV or PM_ENV is production. Confirm both performance tests ran.
The timing gate uses Worker.fetch with the local DB and no provider bindings.
Each of six paths gets one warm-up and five sequential measured reads, 36
requests total. The clock covers routing, DB work, serialization and JSON
decoding. Responses must be HTTP 200 and match the expected payload shape.
The metadata response must include the sample Atlas project.

The following medians are milliseconds on the unchanged application at
`8af60b4`, Node 24 and local PostgreSQL 19. The baseline used the initial
timing probe. The next two runs used the final checks on a fresh sample seed.
The test prints the baseline, current median, limit and individual samples.
Use the same seed and command on each side of a change.

| Read | Baseline | Run 1 | Run 2 | Median must be below |
|---|---:|---:|---:|---:|
| `/api/overview` | 11 | 12.4 | 9.4 | 250 |
| `/api/meta` | 4 | 3.8 | 2.4 | 150 |
| `/api/tickets?limit=50` | 3 | 4.3 | 3.6 | 150 |
| `/api/pending` | 1 | 1.2 | 1.0 | 150 |
| `/api/insights` | 3 | 3.4 | 3.1 | 150 |
| `/api/search?q=projects` | 4 | 4.7 | 3.7 | 150 |

The median tolerates two slow samples. One overview sample took 91 ms during
the second run. The generous ceilings allow for shared-runner contention and
different PostgreSQL versions while catching sustained stalls. Overview gets
more headroom for its larger query set. These small-fixture checks cannot
predict production latency or large-archive scaling.

### Page and fixture coverage

The browser sweep reads the Route declarations in App.tsx and exercises the
built app with the local Worker. Add a deterministic example for any new
parameter or wildcard. The native ticket case follows the seeded title so it
also works after the sequence advances. Only the anonymous digest preview
(401), deliberately absent document (404) and disabled private session probe
(503) are expected failures, each tied to one page, method and URL. The sweep
requires the disabled UI message and verifies the Mission control request
`GET /api/dialog?channel=ping&limit=8` returns 200.

The fixture test checks direct useApi, useSourcedApi and api calls in views
and the insights helper, including conditional and templated paths. Add a
matching fixture or connect an intentional read to an observed route in
`e2e/seeded-reads.ts`. Review explicit mutation paths separately. The drift
check never replays writes. To run the negative controls independently, use
`npm run test:e2e -w @pm/web -- route-contract fixture-contract -g "observer catches|new paths"`.
They verify detection of untracked calls, an invalid unread ping filter (400),
a simulated 500, an aborted request and an uncaught browser exception.

## Perf batch PRJ-609/610/612/613/614 (2026-12-17)

Live before (warm, second call, 2026-12-17 ~01:15 GMT): `/api/meta`
52,419 B / 0.86 s, `/api/pending?limit=20` 692,708 B / 1.68 s (limit was
ignored, bodies included), `/api/search?q=projects` 19,047 B / 1.27 s,
`/api/search/all?q=projects&limit=8` 24,657 B / 1.23 s,
`/api/agents/opencode/standup` ~3.0 s with `narrative: null` (Workers AI
called on every page GET, grounding rejected the text so nothing cached),
`/api/insights` 1.91 MB / 4.15 s (9 sequential queries).

Changes: standup/project-summary narratives are cache-only on normal GETs
(`narrativePending`, `narrativeGeneratedAt`, `cached`; only `?refresh=1`
generates, UI "Refresh summary" button); `/api/pending` paginates
(default 50, max 200), drops bodies unless `include=body`, returns
filtered `total`/`overall`/`facets`, Pending page pages with Previous /
Show more; independent SQL in `insights()`, `search()`, `searchAll()` and
`pendingIssues()` runs via `Promise.all`; the `search_vector` readiness
check is cached per Worker isolate for 10 minutes; `/api/meta?include=`
selects sections/presets (`shell`=agents+scopes only, ~8 KB live, for shell+source filter; agent identities are their own `identities` section, lazy
`projects` for QuickAdd, `filters` for Issues) with ETag/304 unchanged
and no-include backwards compatible. After numbers are measured live
post-deploy and recorded on the tickets/PR.

## Batch 6/7 measurements (2026-12-17)

Live baseline before (3 samples each, this VM): agents inbox 260,008 B
(222 KB in the original baseline; board section alone 176 KB / 100
posts), blockers 270,953 B (pings 145 KB, paths 86 KB), tickets?limit=200
354,748 B, overview 21,200 B / ~0.55–0.70 s TTFB, meta 52,895 B /
~0.42–0.57 s TTFB. Even public /api/health took 0.45–1.16 s from this
VM, so absolute TTFB here is network-bound; payload and query counts
are the controllable part.

Changes: cheap stamp ETags on overview/meta/blockers/tickets/inbox
(one stamp query decides 304, PRJ-753); meta batched into one round
trip; blockers `generatedAt` is the data stamp, not wall clock, pings
default to 20 and `view=compact` drops the path graph; agent inbox
defaults to 20 per section with `limit`/`view=compact`. Entry bundle
154,897 → 90,996 B gzip (lazy shell/toaster/effects, PRJ-759; target
was <130 KB). Galaxy stays: lazy route, demand frameloop, 2D on
mobile/reduced-motion; drei removed but three core dominates
(245,210 → 244,955 B gzip, budget tightened 280 KB → 260 KB, entry
budget 200 KB → 120 KB in scripts/check-bundle.mjs).
