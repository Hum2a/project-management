import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  CollapseToggle,
  Collapsible,
  CollapsibleContent,
  useCollapsibleState,
} from "@/components/ui/collapsible";

type SectionProps = Omit<React.ComponentProps<"section">, "title"> & {
  title?: ReactNode;
  description?: ReactNode;
  header?: ReactNode;
  action?: ReactNode;
  collapseKey?: string;
  defaultOpen?: boolean;
  contentClassName?: string;
  headerClassName?: string;
};

/**
 * A titled content section that can collapse/expand with persisted state.
 * Pass `header` for custom headings; otherwise `title`/`description` render
 * the standard section heading.
 */
export function CollapsibleSection({
  title,
  description,
  header,
  action,
  children,
  className,
  contentClassName,
  headerClassName,
  collapseKey,
  defaultOpen = true,
  ...sectionProps
}: SectionProps) {
  const key = collapseKey ?? (typeof title === "string" ? title : undefined);
  const [open, setOpen] = useCollapsibleState(key, defaultOpen);
  const ariaLabel = typeof sectionProps["aria-label"] === "string" ? sectionProps["aria-label"] : undefined;
  const label = typeof title === "string" ? title : ariaLabel ?? "section";
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <section data-slot="collapsible-section" className={cn("flex flex-col gap-3", className)} {...sectionProps}>
        <div
          data-slot="collapsible-header"
          className={cn("flex min-w-0 items-start justify-between gap-2", headerClassName)}
        >
          {header ?? (
            <div className="min-w-0 flex-1">
              {title ? (
                <h2 className="text-base leading-snug font-semibold tracking-tight">{title}</h2>
              ) : null}
              {description ? (
                <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{description}</p>
              ) : null}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-2">
            {action}
            <CollapseToggle open={open} label={label} />
          </div>
        </div>
        <CollapsibleContent
          inert={!open}
          aria-hidden={!open}
          innerClassName={cn("flex flex-col gap-3", contentClassName)}
        >
          {children}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/**
 * A labelled panel for custom non-Card surfaces (tables, graphs, canvases).
 * Keeps the title strip visible while collapsed so the surface can be restored.
 */
export function CollapsiblePanel({
  label,
  children,
  className,
  innerClassName,
  headerClassName,
  collapseKey,
  defaultOpen = true,
}: {
  label: string;
  children: ReactNode;
  className?: string;
  innerClassName?: string;
  headerClassName?: string;
  collapseKey?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useCollapsibleState(collapseKey ?? label, defaultOpen);
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <div data-slot="collapsible-panel" className={cn("relative", className)}>
        <div
          data-slot="collapsible-panel-header"
          className={cn(
            "flex items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase",
            headerClassName,
          )}
        >
          <span className="min-w-0 truncate">{label}</span>
          <CollapseToggle open={open} label={label} />
        </div>
        <CollapsibleContent
          inert={!open}
          aria-hidden={!open}
          innerClassName={cn("min-w-0", innerClassName)}
        >
          {children}
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}
