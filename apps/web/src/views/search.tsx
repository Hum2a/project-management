import { Search } from "@/components/animate-ui";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { SearchSnippet } from "@/components/search-snippet";
import { Page } from "@/components/page";
import { ToolbarCard } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useApi } from "@/lib/api";
import type { SearchResponse } from "@/lib/types";

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const [draft, setDraft] = useState(q);
  const path = q.trim().length >= 2 ? `/api/search?q=${encodeURIComponent(q.trim())}` : null;
  const { data, error, loading } = useApi<SearchResponse>(path);

  return (
    <Page
      title="Search"
      description={
        data?.mode === "prefix"
          ? "Short queries match titles, descriptions, comments, and documents directly."
          : "Full-text search across issues, comments, documents, and projects."
      }
    >
      <div className="flex max-w-4xl flex-col gap-4">
        <ToolbarCard>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const next = new URLSearchParams(params);
              const value = draft.trim();
              if (value) next.set("q", value);
              else next.delete("q");
              setParams(next);
            }}
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-8"
                aria-label="Search the archive"
                placeholder="Search titles, descriptions, comments, documents…"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
              />
            </div>
            <Button type="submit" size="sm">Search</Button>
          </form>
        </ToolbarCard>
        {!path ? <EmptyState title="Type at least two characters" description="Very short queries use a direct match instead of full text." /> : null}
        {path && loading ? <PageSkeleton /> : null}
        {path && error ? <ErrorState message={error} /> : null}
        {data && path ? <Results data={data} /> : null}
      </div>
    </Page>
  );
}

function Results({ data }: { data: SearchResponse }) {
  const documents = data.documents ?? [];
  const total = data.issues.length + data.comments.length + documents.length + data.projects.length;
  if (total === 0) return <EmptyState title="No matches" description="Try a longer word from a title or comment." />;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground tabular-nums">{total} matching results</p>
      <Group title="Issues" count={data.issues.length}>
        {data.issues.map((issue) => (
          <Link
            key={issue.id}
            to={`/issues/${encodeURIComponent(issue.displayId ?? issue.identifier ?? issue.id)}`}
            className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0 hover:text-primary"
          >
            <span className="font-medium">
              <span className="mr-1.5 font-mono text-xs text-muted-foreground">{issue.displayId ?? issue.identifier}</span>
              {issue.title}
            </span>
            <span className="text-xs text-muted-foreground"><SearchSnippet value={issue.snippet ?? issue.title} /></span>
          </Link>
        ))}
      </Group>
      <Group title="Comments" count={data.comments.length}>
        {data.comments.map((comment) => (
          <Link
            key={comment.id}
            to={`/issues/${comment.issueIdentifier ?? comment.issueId}`}
            className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0 hover:text-primary"
          >
            <span className="font-medium">
              <span className="mr-1.5 font-mono text-xs text-muted-foreground">{comment.issueIdentifier}</span>
              {comment.issueTitle}
            </span>
            <span className="text-xs text-muted-foreground"><SearchSnippet value={comment.snippet ?? comment.body} /></span>
          </Link>
        ))}
      </Group>
      <Group title="Documents" count={documents.length}>
        {documents.map((document) => (
          <Link key={document.id} to={`/documents/${document.id}`} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0 hover:text-primary">
            <span className="font-medium">{document.title ?? "Document"}</span>
            <span className="text-xs text-muted-foreground"><SearchSnippet value={document.snippet ?? document.title} /></span>
          </Link>
        ))}
      </Group>
      <Group title="Projects" count={data.projects.length}>
        {data.projects.map((project) => (
          <Link key={project.id} to={`/projects/${project.id}`} className="py-2 font-medium first:pt-0 last:pb-0 hover:text-primary hover:underline">
            {project.name}
          </Link>
        ))}
      </Group>
    </div>
  );
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <Card size="sm">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2">
          <span>{title}</span>
          <Badge variant="secondary" className="tabular-nums">{count}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col divide-y">
        {children}
      </CardContent>
    </Card>
  );
}
