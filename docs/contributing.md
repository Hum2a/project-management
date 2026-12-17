# Adding a dashboard view

`@hum2a/playground` is not used in this app. For UI work use shadcn/ui, Animate UI and React Bits. Follow the [frontend rules](../apps/web/AGENTS.md) and [design standard](design.md).

1. Add a read function in `apps/worker/src/read.ts` and a `GET /api/...` route in `apps/worker/src/index.ts`. Reads need a token or a signed-in session, like every `/api` path not in `OPEN_API_PATHS` (`packages/core/src/signin.ts`). Anything that writes or replays sync uses the same admin check as `POST /api/sync`.
2. Add a lazy route in `apps/web/src/App.tsx` with `React.lazy`. Heavy modules such as charts stay in the route chunk, not the entry.
3. Add the path to `NAV` in `apps/web/src/components/shell.tsx` and to the command palette page list in `apps/web/src/components/command-menu.tsx`.
4. Build the page with the existing `Page`, `Card`, and table components. Do not introduce a second design system.
5. Cover the read shape with a worker test against Postgres when the route hits the database, and add a Playwright assertion that the route renders when the browser smoke test already walks the shell.

Day buckets default to `Europe/London`. Agent aliases live in `packages/core/src/agents.ts`.

## Tests and docs grow with the feature

Read [testing.md](testing.md) before shipping: suite map, coverage
expectations (matrices/invariants for routing rules, regression tests
named with their ticket, self/alias/empty cases first-class), e2e
fixture rules, safe live-verification fixtures, and the per-feature
test + docs checklist to copy into every PR. A feature without tests
and a docs update is not done.
