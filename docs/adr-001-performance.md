# ADR-001: Engineer the data path for speed, and enforce it with budgets

**Status:** Proposed
**Date:** 2026-12-17
**Deciders:** Humza Butt

## Context

Goal: a fast, light app with no memory growth, keeping every feature and the current design.

Audited `origin/main` at `898db6a`, plus the live site and production database.

### Measured

Timings are three requests per endpoint from one machine, so treat them as indicative, not percentiles.

| Area | Finding |
|---|---|
| `/api/insights` | 2.2 MB of JSON (241 KB on the wire), 350-500 ms. 1,811 issues (1.3 MB) and 2,970 events (746 KB) sent to the browser |
| `/api/blockers` | 253 KB; `pings` 109 KB and `paths` 85 KB |
| `/api/pulls`, `/api/desk` | 146 KB and 180 KB |
| `/api/overview` | 420-560 ms, with about 12 queries run one after another |
| Revalidation | A `304` takes as long as a `200`: every query runs, then the body is hashed |
| Static assets | Hashed files are served `max-age=0, must-revalidate` |
| Placement | No Worker placement is set; the database is in `aws-eu-west-2` |
| Database | `issues`: 251,000 sequential scans. `webhook_receipts`: 85 MB of a 1 GB limit. `pg_stat_statements` is not installed |
| Bundles (gzip) | entry 150 KB, 3D scene 238 KB, charts 111 KB; routes are already lazy |

### Found by reading code

1. **Cross-account cache leak (fix first, independent of this ADR).** `blockersCache` in `apps/worker/src/read.ts` is keyed by `agent` and `project` only, not by account. With sign-in on, one account's unfiltered blockers report can be served to another for 30 seconds. Not reproduced live.
2. **Silent truncation.** `insights()` reads events `ORDER BY occurred_at ASC LIMIT 30000`. Past 30,000 matching events, the newest are dropped.
3. **3D view renders continuously.** `galaxy-scene.tsx` uses the default frame loop, so it draws every frame while idle.
4. **Client cache is bounded by entry count, not size.** `ApiCache` keeps up to 200 responses. Filter variants of large responses can hold a lot of memory.
5. **Live ticker** polls every 25 s with no hidden-tab check, bypasses the ETag cache, and grows a `seen` set for as long as it is mounted.

Already good: lazy routes, request dedupe and abort, ETags, and effect cleanup in the components read. No heap or CPU profile has been taken, so no client memory leak is proven or ruled out.

## Decision

Keep the stack (React, Cloudflare Worker, Neon Postgres). Rebuild the data path around five rules, each enforced by an automated check.

1. **One round trip per request.** Run the Worker next to the database (`"placement": { "region": "aws:eu-west-2" }`). Batch a handler's independent reads with `sql.transaction`, which the scoped client already supports. Merge the session and membership lookups into one query.
2. **Unchanged data costs one lookup.** Keep a per-account data version, bumped by database triggers on write. Build the ETag from account, version, URL, deploy ID and, for time-relative reports, a time bucket. Answer a matching request before running any report query.
3. **Send answers, not tables.** Compute analytics and comparison figures in the Worker using the same `@pm/core` functions the browser uses now. Return ids plus lookup tables instead of repeated objects. Page long lists by key and virtualise their rows.
4. **All retained memory is bounded and owned.** One server cache helper that always includes the account in its key and has a size cap; no other module-level data caches. The client cache evicts by bytes and never evicts subscribed entries. One shared poller that stops when the tab is hidden.
5. **Draw only when something changed.** `frameloop="demand"` with shared geometry for the 3D view. Move the header wave drawing to an `OffscreenCanvas` worker. The visuals stay the same.

Also: serve `/assets/*` with `max-age=31536000, immutable` through the Worker. A `_headers` file was tried and rejected: a missing file falls back to `index.html`, which the header rule would then cache for a year.

## Options considered

### Option A: Fix hotspots one at a time
| Dimension | Assessment |
|---|---|
| Complexity | Low |
| Cost | Days |
| Scalability | Payload and query cost still grow with history |
| Team familiarity | High |

**Pros:** Quick wins, small diffs. **Cons:** Nothing stops the same problems returning.

### Option B: Engineer the data path, with budgets (chosen)
| Dimension | Assessment |
|---|---|
| Complexity | Medium |
| Cost | Weeks, shippable in phases |
| Scalability | Cost follows what is on screen, not total history |
| Team familiarity | High; same stack |

**Pros:** Removes the causes; regressions fail CI. **Cons:** Version triggers and server-side aggregation need careful tests.

### Option C: Re-platform (edge read replica, sync engine or server rendering)
| Dimension | Assessment |
|---|---|
| Complexity | High |
| Cost | Months; a second data store or a rewrite |
| Scalability | Highest |
| Team familiarity | Low |

**Pros:** Near-instant reads possible. **Cons:** Account isolation has to be rebuilt and re-proven, at a data size (about 2,800 issues) that does not need it.

## Trade-off analysis

The measured costs are serial queries, large responses and revalidation that redoes all the work. None of these comes from the choice of platform, so C adds risk without addressing them better than B. A fixes some of them once; B keeps them fixed.

The main risk in B is a stale or cross-account response from the version cache. A table missed by the triggers would serve old data, so a test must list every table a report reads and assert that writing to it bumps the version.

## Budgets (proposed targets, not yet measured against)

| Budget | Target | Check |
|---|---|---|
| Database round trips per read | 2 or fewer, including sign-in | Worker test counting requests |
| API p75 | under 200 ms; `304` under 80 ms | Scheduled run against production |
| Any response | under 200 KB uncompressed | Test on a seeded large dataset |
| Browser memory | under 10% growth over 30 full route loops | Playwright heap test after forced GC |
| Idle CPU | no animation frames on an idle 3D view | Playwright trace |
| Bundles | existing `check-bundle.mjs` limits, never raised silently | CI |

## Consequences

- Easier: adding reports without slowing the app; noticing regressions.
- Harder: each new table or cache has to join the version and account rules.
- Revisit: option C if history grows about tenfold or users are far from London.

## Action items

**Phase 0, now**
1. [x] Key `blockersCache` and the Linear capacity cache by account, with a two-account test.
2. [x] Reverse the event read so the newest events survive the limit.

**Phase 1, small changes with large effect**
3. [ ] Set Worker placement (done); record timings after deploy.
4. [x] Batch queries in `overview` and `agents`; merge the sign-in lookups. (`projectDetail` already ran its queries in parallel.)
5. [x] Immutable caching for hashed assets; `frameloop="demand"`; fix the ticker.
6. [ ] With approval, install `pg_stat_statements` and find the queries behind the `issues` scans before adding indexes.

**Phase 2**
7. [ ] Data-version ETags.
8. [ ] Server-side aggregation for insights; slimmer blockers, desk and pulls responses.
9. [ ] Byte-bounded client cache; shared visibility-aware poller.
10. [ ] Retention for `webhook_receipts` (PRJ-748).

**Phase 3**
11. [ ] List virtualisation and keyset paging; wave drawing in a worker.
12. [ ] Budgets in CI, plus a heap and CPU profiling pass to find anything this review missed.
