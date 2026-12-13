import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { SearchSnippet } from "@/components/search-snippet";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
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
          : "Issues, comments, and documents, with the matching words marked."
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const next = new URLSearchParams(params);
          const value = draft.trim();
          if (value) next.set("q", value);
          else next.delete("q");
          setParams(next);
        }}
      >
        <Input
          aria-label="Search the archive"
          placeholder="Search titles, descriptions, comments, documents"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </form>
      {!path ? <EmptyState title="Type at least two characters" description="Very short queries use a direct match instead of full text." /> : null}
      {path && loading ? <PageSkeleton /> : null}
      {path && error ? <ErrorState message={error} /> : null}
      {data && path ? <Results data={data} /> : null}
    </Page>
  );
}

function Results({ data }: { data: SearchResponse }) {
  const documents = data.documents ?? [];
  const empty = data.issues.length + data.comments.length + documents.length + data.projects.length === 0;
  if (empty) return <EmptyState title="No matches" description="Try a longer word from a title or comment." />;
  return (
    <div className="flex flex-col gap-6">
      <Group title="Issues" count={data.issues.length}>
        {data.issues.map((issue) => (
          <Link key={issue.id} to={`/issues/${encodeURIComponent(issue.displayId ?? issue.identifier ?? issue.id)}`} className="flex flex-col gap-0.5 hover:underline">
            <span>{issue.displayId ?? issue.identifier} {issue.title}</span>
            <span className="text-sm text-muted-foreground"><SearchSnippet value={issue.snippet ?? issue.title} /></span>
          </Link>
        ))}
      </Group>
      <Group title="Comments" count={data.comments.length}>
        {data.comments.map((comment) => (
          <Link key={comment.id} to={`/issues/${comment.issueIdentifier ?? comment.issueId}`} className="flex flex-col gap-0.5 hover:underline">
            <span>{comment.issueIdentifier} {comment.issueTitle}</span>
            <span className="text-sm text-muted-foreground"><SearchSnippet value={comment.snippet ?? comment.body} /></span>
          </Link>
        ))}
      </Group>
      <Group title="Documents" count={documents.length}>
        {documents.map((document) => (
          <Link key={document.id} to={`/documents/${document.id}`} className="flex flex-col gap-0.5 hover:underline">
            <span>{document.title ?? "Document"}</span>
            <span className="text-sm text-muted-foreground"><SearchSnippet value={document.snippet ?? document.title} /></span>
          </Link>
        ))}
      </Group>
      <Group title="Projects" count={data.projects.length}>
        {data.projects.map((project) => (
          <Link key={project.id} to={`/projects/${project.id}`} className="hover:underline">{project.name}</Link>
        ))}
      </Group>
    </div>
  );
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}
