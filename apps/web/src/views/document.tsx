import { Link, useParams } from "react-router";
import { Markdown } from "@/components/markdown";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { useApi } from "@/lib/api";
import { formatWhenTime } from "@/lib/format";

interface DocumentDetail {
  id: string;
  title: string | null;
  content: string | null;
  projectId: string | null;
  projectName: string | null;
  url: string | null;
  updatedAt: string | null;
}

export function DocumentPage() {
  const { id = "" } = useParams();
  const { data, error, loading } = useApi<DocumentDetail>(id ? `/api/documents/${encodeURIComponent(id)}` : null);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Document"><ErrorState message={error ?? "Not found"} /></Page>;
  return (
    <Page
      title={data.title ?? "Document"}
      description={data.updatedAt ? `Updated ${formatWhenTime(data.updatedAt)}` : undefined}
      actions={
        <span className="flex gap-3 text-sm">
          {data.projectId ? <Link className="text-primary hover:underline" to={`/projects/${data.projectId}`}>{data.projectName ?? "Project"}</Link> : null}
          {data.url ? <a className="text-primary hover:underline" href={data.url}>Open in Linear</a> : null}
        </span>
      }
    >
      <article className="max-w-3xl">{data.content ? <Markdown value={data.content} /> : "This document has no body."}</article>
    </Page>
  );
}
