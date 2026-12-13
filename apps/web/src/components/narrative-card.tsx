import { Link } from "react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function NarrativeCard({
  title,
  structured,
  narrative,
  aiConfigured,
  citations,
}: {
  title: string;
  structured: string;
  narrative: string | null;
  aiConfigured: boolean;
  citations?: { id: string; identifier: string | null; title: string | null }[];
}) {
  if (!aiConfigured && !narrative && title === "Project summary") return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {narrative ? (
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wide text-primary">AI-generated</p>
            <p className="mt-1 leading-relaxed">{narrative}</p>
          </div>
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
