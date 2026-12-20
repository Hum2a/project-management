import { Search, Sparkles } from "@/components/animate-ui";
import { useState } from "react";
import { Link } from "react-router";
import { ArrowUpRight } from "lucide-react";
import { Page } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

const STARTER_PROMPTS = [
  "Which agent closed the most bugs in November?",
  "What issues are currently blocked?",
  "Which project has the most open issues?",
  "Who merged the most pull requests this month?",
];

export function AskPage() {
  const [question, setQuestion] = useState<string>(STARTER_PROMPTS[0] ?? "");
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(next: string) {
    if (!next.trim()) return;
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
    <Page title="Ask the archive" description="Query your workspace in plain English through safe, deterministic archive queries.">
      <div className="flex max-w-4xl flex-col gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" />
              Ask a question
            </CardTitle>
            <CardDescription>Questions map to fixed read queries — the model never writes raw SQL.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <form
              className="flex flex-col gap-2 sm:flex-row"
              onSubmit={(event) => {
                event.preventDefault();
                void submit(question);
              }}
            >
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-8"
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  aria-label="Question"
                  placeholder="Ask about agents, projects, blockers, or trends…"
                />
              </div>
              <Button type="submit" disabled={busy}>{busy ? "Asking…" : "Ask"}</Button>
            </form>
            <div className="bits-stagger flex flex-wrap gap-1.5">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => {
                    setQuestion(prompt);
                    void submit(prompt);
                  }}
                  className="rounded-full border bg-muted/40 px-2.5 py-1 text-left text-xs text-muted-foreground transition-all duration-200 hover:border-primary/40 hover:bg-accent hover:text-foreground"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        {error ? (
          <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        ) : null}

        {answer && !answer.answered ? (
          <Card>
            <CardHeader>
              <CardTitle>No matching query template</CardTitle>
              <CardDescription>{answer.message}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="mb-2 text-xs font-medium tracking-wide uppercase text-muted-foreground">Try one of these</p>
              <ul className="flex flex-col gap-1.5 text-sm">
                {answer.examples.map((example) => (
                  <li key={example}>
                    <button
                      type="button"
                      className="rounded-lg border bg-muted/30 px-3 py-2 text-left transition-all duration-200 hover:border-primary/40 hover:bg-accent"
                      onClick={() => {
                        setQuestion(example);
                        void submit(example);
                      }}
                    >
                      {example}
                    </button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ) : null}

        {answer?.answered ? (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Answer</CardTitle>
                {answer.queryId ? (
                  <Badge variant="outline" className="font-mono text-[11px]">{answer.queryId}</Badge>
                ) : null}
              </div>
              {answer.summary ? <CardDescription className="text-foreground">{answer.summary}</CardDescription> : null}
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {Object.keys(answer.params).length > 0 ? (
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {Object.entries(answer.params).map(([k, v]) => (
                    <Badge key={k} variant="secondary" className="font-mono text-[11px]">
                      {k}={v}
                    </Badge>
                  ))}
                </div>
              ) : null}
              <ul className="flex flex-col divide-y rounded-lg border">
                {answer.rows.map((row) => (
                  <li key={`${row.label}-${row.detail}`} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                    {row.href ? (
                      <Link className="inline-flex min-w-0 items-center gap-1 font-medium text-primary hover:underline" to={row.href}>
                        <span className="truncate">{row.label}</span>
                        <ArrowUpRight className="size-3.5 shrink-0" />
                      </Link>
                    ) : (
                      <span className="min-w-0 truncate font-medium">{row.label}</span>
                    )}
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{row.detail}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </Page>
  );
}
