import { Badge } from "@/components/ui/badge";

export function SourceBadge({ kind }: { kind: string | null | undefined }) {
  const label = kind === "github" ? "GitHub" : kind === "projects" ? "Projects" : kind === "linear" ? "Linear" : kind ? kind : "Linear";
  return (
    <Badge variant={kind === "github" ? "secondary" : "outline"} className="uppercase tracking-wide">
      {label}
    </Badge>
  );
}

export function issueHref(issue: { id: string; identifier?: string | null; displayId?: string | null }): string {
  return `/issues/${encodeURIComponent(issue.displayId ?? issue.identifier ?? issue.id)}`;
}
