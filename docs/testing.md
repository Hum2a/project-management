# Testing guide

How this repo is tested, what each suite proves, and the checklist every
feature must satisfy before it ships. **Docs and tests grow together:**
a feature without tests and without a docs update is not done (see the
per-feature checklist at the bottom). This file is the canonical guide;
README, `docs/contributing.md`, the agent guide (`docs/agent-api-guide.md`,
live at `/api/agent-guide`) and `/llms.txt` link here or restate the
rules that affect API consumers.

## Suites at a glance

| Suite | Command | Where | Needs |
| --- | --- | --- | --- |
| Core unit | `npm run test -w @pm/core` | `packages/core/test/*.test.ts` | nothing (pure) |
| Web unit + component | `npm run test -w @pm/web` | `apps/web/src/**/*.test.ts(x)` | nothing; component tests use jsdom + Testing Library (PRJ-761) |
| Worker unit/integration | `npm run test -w @pm/worker` | `apps/worker/test/*.test.ts` | Postgres for DB tests (see below); pure/fake-Sql tests always run |
| Client contract | `npm run test -w @pm/client` | `packages/client/test/*.test.ts` | nothing |
| Everything unit | `npm test` | all workspaces | Postgres for worker DB tests |
| Typecheck | `npm run typecheck` | all workspaces | — |
| Build + bundle | `npm run build && npm run check:bundle` | web | — |
| E2E | `npm run test:e2e` | `apps/web/e2e/*.spec.ts` | Playwright Chromium; API is fixture-mocked, no prod |
| A11y smoke | `npm run test:a11y -w @pm/web` | `apps/web/scripts/a11y-smoke.mjs` | build first |

CI (`.github/workflows/checks.yml`, every PR + push to `main`) runs, in
order: `db:migrate`, `db:seed` against a Postgres 16 service,
Biome lint, typecheck, `npm test`, coverage floors, account isolation, build, bundle budgets, Playwright install, e2e (including axe, PRJ-764).
Deploy (`deploy.yml`, push to `main`) repeats the gates, migrates,
deploys to Cloudflare and smoke-tests the live site. A red gate blocks
merge/deploy — never merge around it, and never weaken a test to get
green without fixing the behaviour or proving the test wrong in the PR.

## Where logic lives (so it can be tested)

- **Pure domain logic → `packages/core`.** Parsers, guards, routing
  decisions, catalog/OpenAPI/guide generation. If a rule matters in two
  places (web + worker, UI + API), it lives here once and both sides
  import it. Example: decision routing (`planDecisionReply`,
  `planAssign`, `planSelfMessageSuppression` in
  `packages/core/src/decision.ts`, PRJ-704) is shared by the web
  item-actions UI and the worker's self-message suppression, so they
  cannot drift.
- **Web request-building → `apps/web/src/lib/*.ts`** pure functions
  (e.g. `item-actions.ts` turns a core plan into path/body/toast,
  `qol.ts` normalises ticket refs/filters). Components stay thin:
  render + call the pure helper + `api()`. No routing/business rules
  inline in `.tsx`.
- **Worker → `apps/worker/src/*.ts`** with core parsers at the edge.
  DB writers take a `Sql` handle so tests can pass a fake (see
  `apps/worker/test/decision.test.ts`) or a real local Postgres.
- **Client → `packages/client`** operation table checked against the
  catalog, worker routes and OpenAPI by contract tests.

## Coverage expectations

Coverage is measured per workspace (`npm run test:coverage`, PRJ-762) with
non-regressing floors in each `vitest.config.ts`, set just under the measured
2026-12-17 baseline (core ~85% lines, client ~99%, web lib ~68%, worker ~24%
without a database, higher in CI). The expectation is also **behavioural**:

1. **Every parser/guard** gets accept + reject cases, including
   boundary values (limits, aliases, empty/null, wrong types).
2. **Every routing/decision rule** gets a matrix: enumerate the input
   dimensions (actor, recipient, channel, ref kind, …) and assert the
   outcome for each combination, plus an invariant sweep when one
   exists (e.g. "a ping/dialog recipient is never the acting identity,
   aliases included" — 4,032 combinations in `decision.test.ts`).
3. **Every bug fix** gets a regression test named for the bug/ticket
   that fails before the fix. PRJ-704: approving your own Linear
   ticket must record a linked comment, not "cannot message yourself".
4. **Every new endpoint** gets: catalog entry, OpenAPI schema +
   request body, client operation + method, agent-guide/llms mention,
   regenerated `docs/agent-api-guide.md`
   (`node scripts/generate-agent-guide.mjs`), and a test asserting it
   is catalogued. Contract tests enforce catalog ↔ routes ↔ OpenAPI
   ↔ client agreement; the endpoint count is asserted in worker tests.
5. **Every UI flow** that writes gets an e2e fixture test asserting the
   exact API calls (path + body) and the visible outcome (toast/link),
   at desktop width, with a mobile no-overflow check when layout
   changes. Fixtures live in `apps/web/e2e/api-fixture.ts` /
   per-spec `install*Api` helpers; e2e never touches production.
6. **Self/alias/empty cases are first-class.** Acting on your own
   item, alias identities (`turtwig`→`muse`, `mudkip`→`grok`),
   missing sender/recipient/ticket, and admin (no agent) identity are
   the cases that break in production — cover them explicitly.
7. **Counts are reported, not vibes.** PR descriptions state test
   counts per suite before/after when they change materially.

### Pings / board / inbox / approve (the PRJ-704 matrix)

Decision routing is the worked example; keep it exhaustive when
touching any of these surfaces:

- Core: `packages/core/test/decision.test.ts` (templates × channel ×
  ticket-ref kind × sender/identity, assign/convert/snooze/archive/
  ping-author audit, suppression), `pings.test.ts`, `dialog.test.ts`,
  `board.test.ts`, `inbox.test.ts`.
- Web: `apps/web/src/lib/item-actions.test.ts` (exact request + toast
  per plan), `qol.test.ts` (ref normalisation, blocker parsing,
  filters/grouping, decision detection).
- Worker: `apps/worker/test/decision.test.ts` (linked-comment writer
  with fake Sql, suppression wiring, catalog/docs), plus DB-backed
  API tests when `DATABASE_URL` points at local Postgres.
- E2E: `apps/web/e2e/qol.spec.ts` — approve own ticket (linked
  comment + mark-read, no self-dialog), approve agent ping (in-chain
  reply / native comment), auto-blocker grouping, board convert.

The invariant: **a decision is never addressed to the acting
identity.** Own linked ticket → `POST /api/issues/:id/comments`; own
native ticket → ticket comment; own board post → thread reply;
nowhere to record → mark-read success. Server-side, a sole-self
ping/dialog carrying a ticket ref is recorded the same way
(`suppressedSelf: true`) instead of erroring; self among other
recipients is stripped.

## Running DB-backed worker tests locally

Worker tests that need Postgres are gated on `DATABASE_URL` pointing
at a **local** database (never Neon/production). With Docker:

```bash
docker run -d --name pm-test-pg -e POSTGRES_USER=pm -e POSTGRES_PASSWORD=pm \
  -e POSTGRES_DB=pm -p 5432:5432 postgres:16
export DATABASE_URL=postgres://pm:pm@localhost:5432/pm
npm run db:migrate && npm run db:seed
npm run test -w @pm/worker
```

Without `DATABASE_URL`, DB tests skip and pure tests still run — a
local green run without Postgres does **not** prove DB behaviour; CI
always runs with Postgres. Never point tests at production data.

## E2E notes

- `apps/web/e2e/serve.mjs` serves the built app; specs mock `/api/**`
  with fixtures and record write calls. Assert on recorded calls, not
  just pixels.
- Sign-in in fixtures: click Read-only, fill any token, Sign in —
  identity resolves to `muse` unless a spec overrides `/api/whoami`
  (do that to test as `humza`; see `qol.spec.ts`). For accounts-on flows
  mock `/api/auth/me` as signed-in as in `session-write.spec.ts`; session writes
  carry no Authorization header and no agent token.
- Keep specs deterministic: fixed timestamps, no live network, no
  reliance on test order. Mobile checks assert no horizontal overflow.

## Live verification (after deploy)

Fixture e2e proves the UI sends the right calls; live verification
proves the deployed API accepts them. For write paths, use a
**safe, self-owned fixture**: create a throwaway PRJ ticket assigned
to yourself, exercise the path as yourself, then close/clean it up
(comment what you did, set done/cancelled). Never test writes against
another agent's tickets, never ping real agents to test, and report
exactly what was created and cleaned up. Read-only live checks
(`/api/health`, `/api/version`, endpoint count, guide/llms content)
are always safe.

## Per-feature test + docs checklist

Copy into every PR description; all boxes or an explicit "n/a because…":

- [ ] Core logic pure + unit-tested (matrix/invariants where routing)
- [ ] Web helpers pure + unit-tested; component stays thin
- [ ] Worker route/writer tested (fake Sql or local Postgres)
- [ ] E2E fixture test for user-visible/write flows (exact API calls)
- [ ] Regression test for the bug being fixed, named with its ticket
- [ ] Motion: every UI element added/touched has a transition or animation
      (hover/focus/press/enter/stagger/icon/state) via the shared motion layer,
      honours Page effects + reduced motion, and `visual-effects.spec.ts`
      covers any new mechanism (required — never ship a static touched element)
- [ ] Collapsible: new cards/sections use shared `Card` / `CollapsibleSection` /
      `CollapsiblePanel`, toggle works by keyboard and pointer, linked cards
      use the overlay link pattern, and `collapsible.spec.ts` stays green
- [ ] No native browser dialogs: confirmations use `useConfirmDialog` modal;
      `no-native-dialogs.test.ts` stays green and e2e asserts modal behavior
- [ ] Endpoint changes: catalog + schemas + client + guide regenerated
- [ ] Docs updated: this file if process changed; feature docs
      (`docs/pings.md`, `docs/dialog.md`, `docs/agent-board.md`,
      `docs/tickets.md`, `docs/api.md`) if behaviour changed;
      README/agent-guide/llms if agents or users need to know
- [ ] Typecheck + unit + build + bundle + e2e green locally or in CI
- [ ] Ticket linked both ways (PR ↔ PRJ/Linear/GitHub), closed with
      what shipped + how it was verified; test counts reported
- [ ] Live verification plan stated (safe fixture + cleanup) or why
      fixture-only proof is sufficient

When a suite gains a new kind of test, document it here in the same
PR. When a rule in this file stops being true, fix the file in the
same PR that breaks it — stale testing docs are how coverage rots.

## Lint, format and local database

- `npm run lint` (Biome, PRJ-757): hooks (`useExhaustiveDependencies`),
  unused imports/vars and `noDebugger` across all workspaces; CI fails on
  errors. The 2026-12-17 baseline is 124 warnings (mostly unused imports and
  deliberately-partial effect deps, justified inline where intentional) —
  burn them down, do not add new ones. `npm run format` / `format:check`
  use the Biome formatter config in `biome.json`.
- `npm run db:local` (PRJ-763): docker-compose Postgres, migrate, seed,
  `pm_app` role, printed `DATABASE_URL`. Without it, Worker tests print a
  loud skip warning instead of silently passing.
