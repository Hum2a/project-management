# Major upgrade plan (PRJ-743)

One major at a time, each as its own PR with green CI, merged only after
the full checks workflow (unit, e2e, isolation, bundle) passes. Order is
lowest blast radius first. Dependabot already opened the PRs; CI state
below was observed 2026-12-17.

| Order | Upgrade | From → to | PR | Status | Notes / breaking-change watch |
| --- | --- | --- | --- | --- | --- |
| 1 | actions/setup-node | 4 → 7 | #252 | merged | CI only. `node-version-file` + npm cache verified unchanged. |
| 2 | actions/checkout | 4 → 7 | #253 | merged | CI only. Credential persistence verified unchanged. |
| 3 | Vitest + @vitest/coverage-v8 | 4.1.12 → 5.1.2 | #269 (replaces #256) | merged | Test runner. Aligned root `@vitest/coverage-v8` to 5.1.2 for clean hoisting with `@testing-library/jest-dom`. |
| 4 | React Router | 7.18.8 → 8.5.4 | #254 | merged | Runtime. Route definitions, error boundary and full e2e suite verified green. |
| 5 | Hono | 4.13.27 → 5.0.3 | #255 | merged | Runtime, security-sensitive. Middleware order, context typing and full suite verified green. |
| 6 | @types/node | 24 → 26 | #270 (closes #258) | held on 24 | Types only. Held on Node 24 LTS via `.github/dependabot.yml` ignore rule until runtime moves to Node 26 (PRJ-742). |
| 7 | TypeScript | 5.9.3 → 7.0.2 | #271 (replaces #257) | merged | Compiler. Removed deprecated `baseUrl` in `apps/web/tsconfig.app.json`, made mixed sync/async Hono handlers `async`, and migrated Playwright contract specs from removed TS JS AST API to `vite`'s `parseAst`. |
| 8 | @cloudflare/workers-types | 4.20250906.0 → 5.20261216.1 | this PR | ready | Types only. Checked under TypeScript 7 across `R2Bucket`, `RateLimit`, `Fetcher`, and scheduled-handler types. |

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
