# Metrics

Definitions match `packages/core/src/metrics.ts`, `packages/core/src/agents.ts`, and `apps/worker/src/read.ts`. Day and week buckets use `Europe/London` unless a read route is called with a valid `tz` query parameter.

| Metric | Meaning | Edge cases |
| --- | --- | --- |
| Cycle time | Median of completion minus the earliest “Picked up by” comment. | Missing pickup, or completion before pickup, is excluded. |
| Lead time | Median of completion minus creation. | Deleted issues are excluded. Archived completed issues still count. |
| Stale | In progress, state name does not contain “review”, and the later of `updated_at` and `started_at` is older than 7 days. | Review issues are not stale. |
| Blocked | `issues.blocked` is true. | Clearing the relation in Linear clears it on the next sync. |
| In review | Current state is started and the name contains “review”. | The flow chart uses state-change history instead of the current name. If an issue has no state events, the current name is the fallback. |
| Streak | Consecutive London calendar days with a completion, ending today, or yesterday if today has none. | Canceled and deleted completions are excluded. |
| ETA | Remaining open issues divided by mean weekly completions over the last four weeks. | Zero velocity leaves the date empty. |
| Freshness | Green if a webhook or sync landed within 24h, amber within 72h, red otherwise or when `last_error` is set. | Empty tables are red. |

Agent keys `mudkip` and `turtwig` are aliases of `grok` and `muse`. On 13 Dec 2026 the live archive had 15 issues stored as `mudkip` and 2 as `turtwig`.

## Project health

`projectHealth` in `packages/core/src/insights.ts` scores each project 0–100
(≥75 on track, ≥50 at risk, otherwise off track; no remaining work = 100).
Deductions, capped per signal: stale share of open issues up to −25, blocked
share up to −25, no completions in 4 weeks −20 (velocity halved vs the prior
4 weeks −10), scope growth (created > completed over 4 weeks) up to −15,
target date passed −20 or ETA after target −15, latest Linear project-update
health off-track −15 / at-risk −8. The project page and Analytics list the
reasons behind each score.

## Rework

An issue is rework for its current agent if its history shows any of: a move
from a review state back to a non-review started state (review bounce), a
reopen from completed to started, or an agent change after the issue had been
in review. Rework rate is distinct rework issues divided by the agent's
completed issues. See `reworkByAgent` in `packages/core/src/insights.ts`.

## Aging work in progress

Flow lists started issues by age since `started_at`, or `picked_up_at` when
start is missing. Age buckets use the shared duration buckets. An item is
stale when it is not in review and the age is at least 7 days.

## Effort, not cost

Effort is estimates, time to close, and pull requests. This archive does not
store subscription prices, usage rates, or cost per issue. Cost tracking was
declined: there is no settings table and no currency on agent pages.

## Work types and specialisation

Bug, Feature, Improvement, infra, and polish match label names
case-insensitively. Any other label, including `agent:*`, counts as other.
Each completed issue has one type. Analytics shows that mix per London week,
per project, and per agent, and each agent's project mix beside it.

## Period comparison

Two inclusive Europe/London date ranges. Created counts issues whose
`created_at` falls in the range. Completed counts completions. Median cycle
time is completion minus pickup, and issues missing either timestamp are
excluded. The delta is period A minus period B.

## Cycles

A cycle view appears only when the archive has cycles. Planned is every
non-deleted issue with that `cycle_id`. Completion rate is completed divided
by planned.

## Workload balance

Per agent: current started issues, queued issues in unstarted, backlog, or
triage, and whole days since the latest completion. An agent with no work in
progress and at least one queued issue is idle with queued work.
