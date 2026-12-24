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
- **Never use browser-native dialogs.** No `alert()`, `confirm()`, `prompt()`,
  `window.alert/confirm/prompt`, or `beforeunload` prompts anywhere in UI code.
  Confirmations and messages always render as accessible in-app modals using
  `useConfirmDialog` (`src/components/ui/confirm-dialog.tsx`, returns
  `requestConfirm` and `confirmDialog` to render) or shadcn `Dialog`.
  Destructive actions use the modal's `destructive` confirm button; Cancel,
  Escape and overlay click resolve `false` without calling the API.
- **Cards and sections collapse by default.** `Card` gets a header chevron
  toggle automatically (unless `collapsible={false}`), keeps its header
  visible while content collapses, and persists open/closed state per route
  in `localStorage`. Use `CollapsibleSection` (`components/collapsible-section.tsx`)
  for titled page sections and `CollapsiblePanel` for custom labelled
  surfaces such as tables, graphs and canvases; `ToolbarCard` and
  `SettingsSection` are collapsible too. Toggles are real buttons with
  `aria-expanded`/`aria-controls` (Radix Collapsible), keyboard-operable and
  stop propagation inside clickable cards. Linked cards use a stretched
  `overlay` link (`data-card-link`) instead of wrapping the Card in `<a>`, so
  the toggle never nests inside an anchor. New custom cards/sections should
  reuse these primitives rather than hand-rolling a collapse state.

## Motion and interaction

**Motion is part of every UI edit.** If you add or touch a control, card, row,
panel, icon, list, menu, modal or state, give it (or repair) its animation on
the way — hover, focus, press, enter, list stagger, icon or state feedback.
Do not leave a touched element static. Fix dead or abrupt motion on nearby
elements you edit too. Motion always follows Appearance → Page effects and
system reduced motion.

- **Shared motion layer.** `src/motion.css` (loaded globally after
  `react-bits/effects.css`) provides the consistent interaction defaults:
  buttons lift on hover and press in; primary buttons get a passing sheen;
  cards/rows/chips/menus/tabs/inputs/checkboxes/progress/empty states animate;
  open selects flip their chevron; sidebar active bars and mobile tab
  indicators animate in. Tokens live in `index.css` (`--motion-fast: 150ms`,
  `--motion-base: 240ms`, `--motion-slow: 460ms`, `--motion-ease`,
  `--motion-spring`). Use the tokens rather than inventing durations.
- **Compose with shadcn.** Keep the Radix trigger, accessible name, focus ring
  and hit area intact. Style new primitives via `data-slot` so the shared
  motion layer covers them; use `transition-all` (not `transition-colors`) when
  an element also moves, lifts or changes shadow, otherwise the movement snaps.
- **Lists and grids stagger.** Put `.bits-stagger` on card grids, list
  containers, table bodies and panel stacks (first 12 children enter with a
  0.42s rise). Page sections already stagger automatically (`Page`,
  `MobileFrame`); add `.bits-stagger` to nested groups.
  Clickable cards/rows that are not links use `data-motion-card` to get the
  hover lift, border highlight, shadow and press scale. Trailing arrow links
  can opt into the nudge with `data-motion-arrow`.
- **Icons move.** Import icons from `@/components/animate-ui`. Prefer the
  Animate UI Lucide registry; add missing variants under
  `src/components/animate-ui/icons`. Use a static Lucide icon only for
  unmatched symbols — the motion layer still nudges static icons on hover and
  flip-select triggers. Interactive icons animate on hover/focus of their
  button, link, tab, option or menu item. Use `data-motion-target` on a
  non-interactive heading or stat when the whole area should trigger the icon.
- **React Bits effects.** Use the adaptations in `src/components/react-bits`
  for header waves/aurora, spotlights (`onPointerMove={spotlight}` +
  `bits-spotlight`), accent text, pixel marks, glare, shine and click sparks.
  Keep large canvases out of lists and pause work off screen.
- **JS motion checks `useVisualEffects`.** Anything using `motion/react` must
  gate initial/exit/layout animation on `useVisualEffects()` / `MotionConfig`
  (both Page effects and reduced motion), not just system reduced motion.
- **Gating and fallbacks.** All motion CSS is wrapped in
  `prefers-reduced-motion: no-preference` and `html[data-page-effects="on"]`;
  reduced motion collapses animation/transition durations and turns off
  decorative canvases. Check both themes (light/dark), Pages effects on/off,
  reduced motion, keyboard navigation and touch — every action must still work.
  Hover-only affordances also appear on focus and stay visible on touch.
- **Visual-effects proof.** Extend `apps/web/e2e/visual-effects.spec.ts` when
  you add a new motion mechanism; it asserts hover-driven icon changes, card
  spotlight, effects-off removal and reduced-motion fallbacks.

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
every route at desktop and mobile widths; `visual-effects.spec.ts` covers
motion gating). Screenshot the pages you touched at 1440×900 and 390×844,
light and dark, before calling it done. Check the motion checklist above for
every element you added or changed.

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

The Issues page opens with whole-archive insight cards: total, done, in flight
and blocked signals, then collapsible status and agent breakdowns with open
priority, source and project chips. Every card or row links into the existing
URL filters; mobile puts the compact cards below search and starts the
breakdown cards collapsed.

Mobile Issues puts search and the Filters button above the results. Applied
filters can be removed individually, and an empty filtered list offers a reset.
Ticket type and priority are available in the filter sheet alongside CSV export.
Resetting filters keeps the selected source.

The Projects directory can be filtered by folder directly. Clearing filters
keeps the current sort and grouping.
