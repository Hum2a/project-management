# Major upgrade plan (PRJ-743)

One major at a time, each as its own PR with green CI, merged only after
the full checks workflow (unit, e2e, isolation, bundle) passes. Order is
lowest blast radius first. Dependabot already opened the PRs; CI state
below was observed 2026-12-17.

| Order | Upgrade | From → to | Dependabot PR | CI | Notes / breaking-change watch |
| --- | --- | --- | --- | --- | --- |
| 1 | actions/setup-node | 4 → 7 | #252 | green | CI only. Verify `node-version-file` + npm cache behaviour unchanged. |
| 2 | actions/checkout | 4 → 7 | #253 | running | CI only. Check credential persistence defaults before merging. |
| 3 | Vitest | 4.1.12 → 5.1.2 | #256 | green | Test runner only. Watch config/coverage defaults and fake-timer behaviour in worker tests. |
| 4 | React Router | 7.18.8 → 8.5.4 | #254 | green | Runtime. Audit route definitions, `BrowserRouter`, lazy route error handling (PRJ-758 boundary must keep working) and e2e route sweep. |
| 5 | Hono | 4.13.27 → 5.0.3 | #255 | green | Runtime, security-sensitive (4.13.15 advisories were PRJ-738). Audit middleware order, context typing, `c.json` status typing in `apps/worker/src/index.ts`. |
| 6 | @types/node | 24 → 26 | #258 | green | Types only, but engines/CI stay Node 24 LTS (PRJ-742); do not let types drift ahead of runtime APIs actually used. Prefer holding until Node 26 is the runtime or pinning types to 24. |
| 7 | TypeScript | 5.9.3 → 7.0.2 | #257 | **red** | Compiler. Fix the type errors on the PR branch first; expect stricter inference and removed legacy options across all four workspaces. Land alone, no other changes in the PR. |
| 8 | @cloudflare/workers-types | 4.x → 5.x | — | — | Types only. No Dependabot PR yet; bump manually after TypeScript 7 so new lib types are checked by the new compiler. Watch `R2Bucket`, `RateLimit`, `Fetcher` and scheduled-handler types. |

Rules:

- Never combine two majors in one PR; a red CI must be attributable.
- Runtime majors (React Router, Hono) merge only with the e2e suite and
  post-deploy smoke green, and get a manual pass over login, board,
  pings and ticket write flows.
- If a major needs code changes beyond mechanical fixes, split them:
  preparatory refactor on the old version first, then the bump.
- Dependabot keeps opening these; closing a PR without merging just
  reopens it next cycle — merge, or pin with a comment here explaining
  the hold (as with @types/node above).
