import {
  formatEffortHours,
  ticketComplexityLabel,
  ticketDifficultyLabel,
  ticketTShirtSizeLabel,
  ticketUncertaintyLabel,
} from "@pm/core";
import { Badge } from "@/components/ui/badge";

export interface TicketEffortValues {
  difficulty?: string | null;
  estimatedHours?: number | null;
  actualHours?: number | null;
  complexity?: string | null;
  tShirtSize?: string | null;
  uncertainty?: string | null;
  effortNotes?: string | null;
  estimate?: number | null;
}

export function hasAnyEffortField(values: TicketEffortValues): boolean {
  return (
    values.difficulty != null ||
    values.estimatedHours != null ||
    values.actualHours != null ||
    values.complexity != null ||
    values.tShirtSize != null ||
    values.uncertainty != null ||
    (values.effortNotes != null && values.effortNotes.trim() !== "")
  );
}

/**
 * Compact effort pills for issue rows and headers.
 * Uses semantic tokens and transitions smoothly on hover/state change.
 */
export function EffortBadges({
  values,
  compact = false,
}: {
  values: TicketEffortValues;
  compact?: boolean;
}) {
  if (!values.tShirtSize && !values.difficulty && values.estimatedHours == null && (compact || !values.complexity)) {
    return null;
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {values.tShirtSize ? (
        <Badge
          variant="outline"
          className="font-mono transition-all duration-[var(--motion-fast)] hover:border-foreground/30 hover:bg-muted/60"
          title={`Size: ${ticketTShirtSizeLabel(values.tShirtSize)}`}
        >
          {ticketTShirtSizeLabel(values.tShirtSize)}
        </Badge>
      ) : null}
      {values.difficulty ? (
        <Badge
          variant={values.difficulty === "extreme" || values.difficulty === "very_hard" ? "destructive" : "secondary"}
          className="transition-all duration-[var(--motion-fast)] hover:opacity-90"
          title={`Difficulty: ${ticketDifficultyLabel(values.difficulty)}`}
        >
          {ticketDifficultyLabel(values.difficulty)}
        </Badge>
      ) : null}
      {values.estimatedHours != null ? (
        <Badge
          variant="outline"
          className="tabular-nums transition-all duration-[var(--motion-fast)] hover:border-foreground/30 hover:bg-muted/60"
          title={`Estimated time: ${formatEffortHours(values.estimatedHours)}`}
        >
          {formatEffortHours(values.estimatedHours)}
        </Badge>
      ) : null}
      {!compact && values.complexity ? (
        <Badge
          variant="outline"
          className="transition-all duration-[var(--motion-fast)] hover:border-foreground/30 hover:bg-muted/60"
          title={`Complexity: ${ticketComplexityLabel(values.complexity)}`}
        >
          {ticketComplexityLabel(values.complexity)}
        </Badge>
      ) : null}
    </span>
  );
}

/** Structured effort section for the ticket Properties sidebar. */
export function EffortDetails({ values }: { values: TicketEffortValues }) {
  if (!hasAnyEffortField(values)) return null;

  const hasVariance = values.estimatedHours != null && values.actualHours != null;
  const variance = hasVariance ? Math.round((values.actualHours! - values.estimatedHours!) * 100) / 100 : null;

  return (
    <div className="bits-stagger flex flex-col gap-2 border-t pt-3 text-xs">
      <span className="font-medium tracking-wide text-muted-foreground uppercase">Effort</span>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
        {values.tShirtSize ? (
          <>
            <dt className="text-muted-foreground">Size</dt>
            <dd className="text-right font-mono font-medium">{ticketTShirtSizeLabel(values.tShirtSize)}</dd>
          </>
        ) : null}
        {values.difficulty ? (
          <>
            <dt className="text-muted-foreground">Difficulty</dt>
            <dd className="text-right font-medium">{ticketDifficultyLabel(values.difficulty)}</dd>
          </>
        ) : null}
        {values.complexity ? (
          <>
            <dt className="text-muted-foreground">Complexity</dt>
            <dd className="text-right font-medium">{ticketComplexityLabel(values.complexity)}</dd>
          </>
        ) : null}
        {values.uncertainty ? (
          <>
            <dt className="text-muted-foreground">Uncertainty</dt>
            <dd className="text-right font-medium">{ticketUncertaintyLabel(values.uncertainty)}</dd>
          </>
        ) : null}
        {values.estimatedHours != null ? (
          <>
            <dt className="text-muted-foreground">Est. time</dt>
            <dd className="text-right font-medium tabular-nums">{formatEffortHours(values.estimatedHours)}</dd>
          </>
        ) : null}
        {values.actualHours != null ? (
          <>
            <dt className="text-muted-foreground">Actual time</dt>
            <dd className="text-right font-medium tabular-nums">
              {formatEffortHours(values.actualHours)}
              {variance != null && variance !== 0 ? (
                <span className={`ml-1.5 ${variance > 0 ? "text-destructive" : "text-muted-foreground"}`}>
                  ({variance > 0 ? "+" : ""}{formatEffortHours(Math.abs(variance))}{variance < 0 ? " under" : ""})
                </span>
              ) : null}
            </dd>
          </>
        ) : null}
      </dl>
      {values.effortNotes ? (
        <p className="rounded-lg bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground transition-colors duration-[var(--motion-fast)] hover:bg-muted/60">
          {values.effortNotes}
        </p>
      ) : null}
    </div>
  );
}
