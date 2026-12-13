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
