import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "@/lib/utils";

/** Shared filter chip (docs/design.md): one height/radius for every filter row. */
export function FilterChip({ to, active, children }: { to: string; active?: boolean; children: ReactNode }) {
  return (
    <Link
      to={to}
      data-slot="filter-chip"
      aria-current={active ? "true" : undefined}
      className={cn(
        "inline-flex h-8 items-center rounded-lg border px-2.5 text-sm whitespace-nowrap transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "border-transparent bg-primary font-medium text-primary-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}
