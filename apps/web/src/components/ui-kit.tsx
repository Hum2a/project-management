import { spotlight } from "@/components/react-bits";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { AnimatedNumber } from "@/components/animated-number";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CollapseToggle, Collapsible, CollapsibleContent, useCollapsibleState } from "@/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type StatusTone = "neutral" | "success" | "warning" | "danger" | "info";

const TONE_DOT: Record<StatusTone, string> = {
  neutral: "bg-muted-foreground/60",
  success: "bg-[var(--status-success)]",
  warning: "bg-[var(--status-warning)]",
  danger: "bg-[var(--status-danger)]",
  info: "bg-[var(--status-info)]",
};

const TONE_ICON_BG: Record<StatusTone, string> = {
  neutral: "bg-muted text-muted-foreground",
  success: "bg-[color-mix(in_oklch,var(--status-success)_14%,transparent)] text-[var(--status-success)]",
  warning: "bg-[color-mix(in_oklch,var(--status-warning)_16%,transparent)] text-[var(--status-warning)]",
  danger: "bg-[color-mix(in_oklch,var(--status-danger)_14%,transparent)] text-[var(--status-danger)]",
  info: "bg-[color-mix(in_oklch,var(--status-info)_14%,transparent)] text-[var(--status-info)]",
};

const TONE_BORDER: Record<StatusTone, string> = {
  neutral: "",
  success: "border-l-2 border-l-[var(--status-success)]",
  warning: "border-l-2 border-l-[var(--status-warning)]",
  danger: "border-l-2 border-l-[var(--status-danger)]",
  info: "border-l-2 border-l-[var(--status-info)]",
};

export function StatusDot({ tone = "neutral", pulse = false, className }: { tone?: StatusTone; pulse?: boolean; className?: string }) {
  return (
    <span className={cn("relative inline-flex size-2 shrink-0", className)} aria-hidden="true">
      {pulse ? <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-50", TONE_DOT[tone])} /> : null}
      <span className={cn("relative inline-flex size-2 rounded-full", TONE_DOT[tone])} />
    </span>
  );
}

export function KpiCard({
  label,
  value,
  hint,
  tip,
  icon,
  tone = "neutral",
  href,
  compact = false,
  className,
}: {
  label: string;
  value: string | number;
  hint?: ReactNode;
  tip?: string;
  icon?: ReactNode;
  tone?: StatusTone;
  href?: string;
  compact?: boolean;
  className?: string;
}) {
  const labelNode = tip ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="relative z-20 cursor-help underline decoration-dotted underline-offset-2">{label}</span>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  ) : (
    label
  );

  return (
    <Card
      data-motion-target=""
      data-tone={tone}
      onPointerMove={spotlight}
      size={compact ? "sm" : "default"}
      collapseLabel={label}
      overlay={
        href ? (
          <Link
            to={href}
            data-card-link=""
            aria-label={`Open ${label}`}
            className="absolute inset-0 z-10 rounded-xl focus-visible:outline-none"
          />
        ) : null
      }
      className={cn(
        "bits-kpi bits-spotlight h-full transition-all duration-200",
        href ? "hover:bg-accent/35 hover:ring-ring/40" : "",
        tone !== "neutral" && compact ? TONE_BORDER[tone] : "",
        className,
      )}
    >
      <CardHeader className={cn(compact ? "gap-1 pb-0.5" : "gap-1.5 pb-1")}>
        <div className="flex items-center justify-between gap-2">
          <CardDescription className="truncate text-xs font-medium tracking-wide uppercase">{labelNode}</CardDescription>
          {icon ? (
            <span className={cn("bits-kpi-icon flex size-7 shrink-0 items-center justify-center rounded-lg", TONE_ICON_BG[tone])}>
              {icon}
            </span>
          ) : null}
        </div>
        <CardTitle
          className={cn(
            "font-semibold tracking-tight tabular-nums",
            compact ? "group-data-[size=sm]/card:text-xl leading-7" : "text-3xl leading-9",
          )}
        >
          {typeof value === "number" ? <AnimatedNumber value={value} /> : value}
        </CardTitle>
      </CardHeader>
      {hint ? (
        <CardContent className={cn("mt-auto text-muted-foreground", compact ? "truncate text-xs" : "text-xs leading-5")}>
          {hint}
        </CardContent>
      ) : null}
    </Card>
  );
}

export function ToolbarCard({
  children,
  className,
  label = "Filters and actions",
  collapseKey,
  defaultOpen = true,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
  collapseKey?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useCollapsibleState(collapseKey, defaultOpen);
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <div
        data-slot="toolbar-card"
        className={cn(
          "surface-card relative flex flex-col gap-3 rounded-xl border bg-card/90 p-3 backdrop-blur-xs",
          !open && "min-h-11",
          className,
        )}
      >
        {!open ? (
          <span className="pr-10 text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</span>
        ) : null}
        <CollapsibleContent
          inert={!open}
          aria-hidden={!open}
          innerClassName={cn("flex flex-col gap-3", open && "pr-8")}
        >
          {children}
        </CollapsibleContent>
        <CollapseToggle open={open} label={label} className="absolute top-2 right-2" />
      </div>
    </Collapsible>
  );
}

export function DeltaPill({ value }: { value: string }) {
  const positive = value.startsWith("+") && value !== "+0";
  const negative = value.startsWith("-");
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
        positive
          ? "bg-[color-mix(in_oklch,var(--status-success)_14%,transparent)] text-[var(--status-success)]"
          : negative
            ? "bg-[color-mix(in_oklch,var(--status-danger)_14%,transparent)] text-[var(--status-danger)]"
            : "bg-muted text-muted-foreground",
      )}
    >
      {value}
    </span>
  );
}
