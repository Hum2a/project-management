import { useState } from "react";
import { Link } from "react-router";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";

interface AskRow {
  label: string;
  detail: string;
  href: string | null;
}

interface AskAnswer {
  answered: boolean;
  message: string | null;
  examples: string[];
  queryId: string | null;
  params: Record<string, string>;
  summary: string | null;
  rows: AskRow[];
}

export function AskPage() {
  const [question, setQuestion] = useState("Which agent closed the most bugs in November?");
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(next: string) {
    setBusy(true);
    setError(null);
    try {
      setAnswer(await api<AskAnswer>("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: next }),
      }));
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Ask failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page title="Ask the archive" description="Questions run through a fixed set of read queries. The model never writes SQL.">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(question);
        }}
      >
        <Input value={question} onChange={(event) => setQuestion(event.target.value)} aria-label="Question" />
        <Button type="submit" disabled={busy}>{busy ? "Asking…" : "Ask"}</Button>
      </form>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {answer && !answer.answered ? (
        <div className="text-sm">
          <p>{answer.message}</p>
          <ul className="mt-2 flex flex-col gap-1 text-muted-foreground">
            {answer.examples.map((example) => (
              <li key={example}>
                <button type="button" className="text-left hover:underline" onClick={() => { setQuestion(example); void submit(example); }}>
                  {example}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {answer?.answered ? (
        <div className="flex flex-col gap-2 text-sm">
          <p>{answer.summary}</p>
          <p className="text-xs text-muted-foreground">Query {answer.queryId} · {JSON.stringify(answer.params)}</p>
          <ul className="flex flex-col gap-1">
            {answer.rows.map((row) => (
              <li key={`${row.label}-${row.detail}`}>
                {row.href ? <Link className="text-primary hover:underline" to={row.href}>{row.label}</Link> : <span>{row.label}</span>}
                <span className="text-muted-foreground"> {row.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Page>
  );
}
