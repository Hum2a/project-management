import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatWhenTime } from "@/lib/format";

export function NarrativeCard({
  title,
  structured,
  narrative,
  aiConfigured,
  citations,
  cached,
  narrativePending,
  narrativeLimited,
  narrativeGeneratedAt,
  onRefresh,
  refreshing,
}: {
  title: string;
  structured: string;
  narrative: string | null;
  aiConfigured: boolean;
  citations?: { id: string; identifier: string | null; title: string | null }[];
  cached?: boolean;
  narrativePending?: boolean;
  narrativeLimited?: "account" | "site" | null;
  narrativeGeneratedAt?: string | null;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  if (!aiConfigured && !narrative && title === "Project summary") return null;
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>{title}</CardTitle>
        {aiConfigured && onRefresh ? (
          <Button size="sm" variant="outline" onClick={onRefresh} disabled={refreshing}>
            {refreshing ? "Refreshing…" : "Refresh summary"}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {narrative ? (
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wide text-primary">
              AI-generated{cached ? " · cached" : ""}
              {narrativeGeneratedAt ? ` · ${formatWhenTime(narrativeGeneratedAt)}` : ""}
            </p>
            <p className="mt-1 leading-relaxed">{narrative}</p>
          </div>
        ) : narrativeLimited ? (
          <p className="text-muted-foreground">
            Daily AI limit reached{narrativeLimited === "site" ? " for the whole site" : " for this account"} — the structured summary below still works, and the limit resets at midnight UTC.
          </p>
        ) : narrativePending ? (
          <p className="text-muted-foreground">AI summary not generated yet — use Refresh summary to generate it.</p>
        ) : null}
        <pre className="whitespace-pre-wrap font-sans text-muted-foreground">{structured}</pre>
        {citations && citations.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {citations.map((item) => (
              <li key={item.id}>
                <Link className="text-primary hover:underline" to={`/issues/${encodeURIComponent(item.identifier ?? item.id)}`}>
                  {item.identifier ?? item.id}
                </Link>
                {item.title ? <span className="text-muted-foreground"> {item.title}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
