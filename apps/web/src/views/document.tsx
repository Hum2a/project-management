import { ExternalLink, FolderOpen as FolderKanban } from "@/components/animate-ui";
import { Link, useParams } from "react-router";
import { Markdown } from "@/components/markdown";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
        <>
          {data.projectId ? (
            <Button size="sm" variant="outline" asChild>
              <Link to={`/projects/${data.projectId}`}>
                <FolderKanban className="size-3.5" />
                {data.projectName ?? "Project"}
              </Link>
            </Button>
          ) : null}
          {data.url ? (
            <Button size="sm" variant="outline" asChild>
              <a href={data.url} target="_blank" rel="noreferrer">
                <ExternalLink className="size-3.5" />
                Open in Linear
              </a>
            </Button>
          ) : null}
        </>
      }
    >
      <Card className="max-w-4xl" collapseLabel="Document">
        <CardContent className="pt-2">
          <article className="max-w-3xl">
            {data.content ? <Markdown value={data.content} /> : <p className="text-muted-foreground">This document has no body.</p>}
          </article>
        </CardContent>
      </Card>
    </Page>
  );
}
