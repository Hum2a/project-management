# Projects frontend

- Use [shadcn/ui](https://ui.shadcn.com/) for controls, layout primitives and accessible interactions. Check `src/components/ui` before installing more. Keep Radix focus, keyboard and slot behaviour intact.
- Use [Animate UI](https://animate-ui.com/) for animated icons. Import the shared interactive glyphs from `@/components/animate-ui`. Add missing Lucide variants from the Animate UI registry under `src/components/animate-ui/icons`. Prefer the correct static icon if no equivalent exists.
- Use [React Bits](https://reactbits.dev/) for visual effects. Reuse the adaptations in `src/components/react-bits` and preserve license notices. Use theme variables, keep data readable and avoid expensive per-row animation loops.
- Respect Appearance → Page effects and system reduced motion. Use `useVisualEffects` for optional JavaScript effects. Keep keyboard, pointer and touch interactions usable without animation.
- Check desktop and mobile layouts, light and dark themes, keyboard navigation, reduced motion, the web build and the existing bundle budgets.
