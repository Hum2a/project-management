import { useLocation } from "react-router";
import { readPageEffectsEnabled } from "@/lib/theme-preferences";
import { cn } from "@/lib/utils";

/** Subtle per-route header backgrounds (reactbits-inspired aurora). */
export function PageHeaderEffects() {
  const { pathname } = useLocation();
  if (!readPageEffectsEnabled()) return null;
  if (typeof document !== "undefined" && document.documentElement.dataset.reducedMotion === "true") {
    return null;
  }

  const variant = effectVariant(pathname);
  if (!variant) return null;

  return (
  <div
    aria-hidden
    className={cn("page-header-effect pointer-events-none absolute inset-x-0 top-0 h-48 overflow-hidden opacity-70", variant)}
  />
  );
}

function effectVariant(pathname: string): string | null {
  if (pathname === "/" || pathname === "") return "page-header-effect-overview";
  if (pathname.startsWith("/agents")) return "page-header-effect-agents";
  if (pathname.startsWith("/projects")) return "page-header-effect-projects";
  if (pathname.startsWith("/flow")) return "page-header-effect-flow";
  if (pathname.startsWith("/activity")) return "page-header-effect-activity";
  if (pathname.startsWith("/issues")) return "page-header-effect-issues";
  return null;
}