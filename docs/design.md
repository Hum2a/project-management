# Design standard

Projects uses shadcn/ui for controls, Animate UI for interactive icons and React Bits for effects. Keep the layout compact. Every agent building UI should follow [the frontend rules](../apps/web/AGENTS.md) and update this guide when changing conventions. Tokens live in `apps/web/src/index.css`.

## Layout

- Every page renders through `Page` (`components/page.tsx`) on desktop and
  `MobileFrame` on mobile. Never hand-roll a page header. Detail pages (`/issues/*`,
  `/projects/:id`, `/agents/:key`) pass `breadcrumbs` so users can jump back to
  their parent list on desktop and mobile.
- Navigation defaults to **Overseer** mode (persisted in Appearance settings):
  human core groups (`Workspace`, `Coordination`) and `Recent` visited pages sit
  at the top of the sidebar and mobile `More` sheet, while `Operations`,
  `Insights`, `System`, and `Fun` (Achievements, Year recap, Galaxy) collapse on
  desktop so every route remains reachable in two clicks or fewer.
- Content measure: `--page-max-width: 80rem`, centred, `--page-padding: 1.5rem`
  (1rem on small screens). Prose/feed/detail pages narrow further to
  `max-w-4xl` (board, issue detail) so text lines stay readable.
- Vertical rhythm: `--layout-gap: 1rem` between page sections and card grids.
  Inside a card or filter row, `gap-2`/`gap-3`. No other section gaps.
- Compact density (`data-density="compact"`) shrinks `--layout-gap` and
  `--page-padding`; use the variables, not fixed values, for page-level spacing.

## Type scale

Inter, body 14px (`text-sm`). One step per role, nothing in between:

| Role | Class |
| --- | --- |
| Page title (desktop) | `text-xl leading-7 font-semibold tracking-tight` |
| Page title (mobile) | `text-2xl leading-8 font-semibold tracking-tight` |
| Card / section title | `text-base font-semibold tracking-tight` (CardTitle default) |
| Body | `text-sm leading-5` |
| Description / secondary | `text-sm text-muted-foreground` |
| Caption / table header / stat label | `text-xs` (stat labels + table heads: `font-medium tracking-wide uppercase`) |
| Stat number | `text-3xl leading-9 font-semibold tracking-tight tabular-nums` |
| Mini stat number | `text-xl leading-7 font-semibold tabular-nums` |

Numbers that align in columns or compare across cards always get
`tabular-nums` (tables get it globally). Arbitrary sizes (`text-[11px]` etc.)
only inside avatars/heatmaps where the box is fixed.

## Colour

- Semantic tokens only (`bg-card`, `text-muted-foreground`, `border`,
  `bg-primary`, `text-destructive`, `--chart-1..5`). No raw palette classes
  (`bg-red-500`, `text-emerald-500`) except status dots.
- Light and dark both ship; check both. `muted-foreground` is the floor for
  text contrast — never lighter for real content.
- Page-header aurora washes fade out via mask; they must never end in a hard
  edge across a card.

## Components

- Buttons: shadcn `Button`, `size="sm"` in toolbars, default in forms/dialogs.
  One primary (`default`) action per view, top-right in the page header.
- Filter chips: `FilterChip` (`components/filter-chip.tsx`) — 32px tall,
  `rounded-lg`, primary fill when active. No hand-rolled chip classes.
- Inputs/selects: shadcn `Input`; native `<select>` is styled globally in
  `index.css` to match (same height/radius/ring) — don't add per-instance
  height/border classes to it.
- Cards: `rounded-xl`, `--card-spacing: 1rem`. Stat cards are `h-full` with
  the hint pinned by `mt-auto` so numbers align across a row even when
  descriptions wrap differently.
- Badges: pill, `text-xs`. State colours come from `stateVariant`.
- Tables: header row is caption-style (see type scale), cells `px-3 py-2.5`,
  numeric columns right-aligned or tabular.
- Radius ladder: cards/panels `rounded-xl`, controls `rounded-lg`, badges pill.
- Icons: 16px (`size-4`) in nav and buttons, one distinct icon per nav
  destination, always with a text label in navigation.

## Motion and interaction

- Compose effects with existing shadcn controls. Keep the Radix trigger, accessible name, focus ring and hit area intact.
- Import icons from `@/components/animate-ui`. Prefer the Animate UI Lucide registry. Use a static icon for unmatched symbols. Use `data-motion-target` on a non-interactive heading or stat when the whole area should trigger the icon.
- Use the React Bits adaptations in `src/components/react-bits` for header waves, spotlights, accent text and selection feedback. Keep large canvases out of lists and pause work off screen.
- Honour both the Page effects switch and reduced motion. Check both themes and verify that every action still works by keyboard and touch.

## States

- Loading: `PageSkeleton` (matches page padding/measure).
- Empty: `EmptyState` with a title and a next step — never a bare sentence.
- Error: `ErrorState` inside the normal `Page` shell.
- Hover-only affordances (e.g. Export PNG) must also appear on focus and stay
  visible on touch (`md:opacity-0` pattern).

## Responsive

- Breakpoints: mobile shell below the layout-mode switch (see
  `hooks/use-layout.ts`), then Tailwind `sm/md/lg/xl` inside pages.
- No horizontal page overflow at 360px; wide tables/charts scroll inside
  their own container. Long names truncate (`min-w-0` + `truncate`), never
  push the layout.
- Touch: coarse pointers get ≥36px button/select height globally; primary
  mobile actions ≥44px. Filter chips stay 32px visually but are links in a
  wrapping row — keep tap spacing `gap-2`.
- Focus is always visible (`:focus-visible` ring in `index.css`); selected
  list rows use a quiet inset ring, not a 2px outline.

## Checking your work

`npm run build` + `npm run test:e2e` (layout spec asserts no overflow on
every route at desktop and mobile widths). Screenshot the pages you touched
at 1440×900 and 390×844, light and dark, before calling it done.

## Ticket templates and approvals

The New ticket form offers templates for features, bug fixes, design, QA,
research and merge or deploy approvals. A template selects the native ticket
type and appends missing Markdown headings to the current draft. Suggested
agents are ranked by open assignments within each template's candidate list,
using the Swarm overview and the selected project's write restrictions. The
user accepts the suggestion or chooses the agent directly.

The Overview's Open approvals shortcut opens the Issues list filtered to
unfinished Approval tickets. Record the decision and authorisation reference
in the ticket. Use pull requests for code changes and obtain explicit approval
or reference existing authorisation before merging or deploying.

## Finding issues and projects

Mobile Issues puts search and the Filters button above the results. Applied
filters can be removed individually, and an empty filtered list offers a reset.
Ticket type and priority are available in the filter sheet alongside CSV export.
Resetting filters keeps the selected source.

The Projects directory can be filtered by folder directly. Clearing filters
keeps the current sort and grouping.
