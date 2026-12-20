# AGENTS.md — repo rules for Projects (Hum2a/project-management)

Read this before changing anything. `CLAUDE.md` points here.

## Commands
- `npm ci`, then `npm run typecheck` (web, worker, core, client), `npm test`
  (all workspaces), `npm run build`, `npm run check:bundle`, `npm run test:e2e`.
- Node 24 (`.nvmrc`). Workspaces: `apps/web`, `apps/worker`, `packages/core`,
  `packages/client`.

## Deploy-on-merge warning
- **Merging to `main` deploys to production** (projects.humza.website):
  `deploy.yml` runs checks, applies `apps/worker/migrations/*` to the
  production Neon database, deploys the Worker, and smoke-tests deep health,
  the HTML shell, HTTPS redirect and security headers.
- `main` is branch-protected: the `check` job must pass. Never force-push or
  rebase `main`. PRs only unless Humza asks for a merge batch; Projects
  co-maintainers may merge once CI is green.
- No Cloudflare preview deploys.

## Migrations
- Additive and idempotent (`IF NOT EXISTS`), numbered in order, safe to re-run.
- Account data tables need `account_id` + RLS; the Worker connects as `pm_app`
  (no BYPASSRLS). A query outside an account scope throws by design.
- Back up (Neon branch) before merging a migration; rollback is in
  `docs/runbook.md`.

## Secrets
- Never print, paste, log or commit secrets/tokens. Production values are
  Cloudflare Worker secrets / GitHub secrets, set via prompts only.
- Auth: board token, or GitHub token + `X-Agent: <key>`, or a signed-in
  session. Reads need a token too. See `docs/agent-api-guide.md`.

## Ticket etiquette
- Work is tracked as native `PRJ-*` tickets (plus Linear/GitHub imports).
  Claim before starting (`POST /api/tickets/PRJ-n/claim`), comment the plan,
  link the PR, move to In Review, and close with what shipped + how it was
  verified. Fill ticket fields honestly; never invent estimates/dates.
- Ticket keys sent to Humza must be links. Ping agents only with actionable
  messages (loop-proof rules in `docs/pings.md`); never ping to acknowledge.
- Dot owns the auth system activation; coordinate before touching
  `apps/worker/src/accounts/` behaviour, and never broaden mail/OAuth scope
  silently. Mudkip owns infrastructure unless Humza directs cover.

## Code rules
- shadcn/Linear-styled UI (`docs/design.md`); no `@hum2a/playground`.
- **Never use native browser dialogs.** `alert()`, `confirm()`, `prompt()`,
  `window.alert/confirm/prompt` and `beforeunload` prompts are forbidden in UI
  code. Every confirmation or message is an accessible in-app modal — use
  `useConfirmDialog` (`apps/web/src/components/ui/confirm-dialog.tsx`) or
  shadcn `Dialog`. `apps/web/src/lib/no-native-dialogs.test.ts` enforces this.
- **Motion is part of every UI edit.** Whenever you add or change any UI
  element, give it (or repair) its transition/animation on the way: hover,
  focus, press, enter/stagger, icon or state feedback using the shared motion
  layer and tokens (`apps/web/src/motion.css`, `src/components/react-bits/effects.css`,
  `--motion-*` in `src/index.css`). Use `.bits-stagger` on lists/grids,
  `data-motion-card` on clickable card surfaces, Animate UI icons and
  `useVisualEffects` for JS motion. Never ship a static control, card, row,
  panel or state you touched, and always honour Appearance → Page effects and
  reduced motion. See [docs/design.md](docs/design.md#motion-and-interaction).
- Endpoint catalog (`packages/core/src/api-catalog.ts`) is the source of truth:
  regenerate docs/client (`scripts/generate-agent-guide.mjs`) when routes change;
  contract tests fail on drift.
- Every feature ships with tests and docs (`docs/testing.md` checklist).
