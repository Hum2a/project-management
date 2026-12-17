import { Copy } from "@/components/animate-ui";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { adminHeaders, api, ApiError } from "@/lib/api";

interface DigestPreview {
  date: string;
  subject: string;
  text: string;
}

export function DigestPage() {
  const [preview, setPreview] = useState<DigestPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsAdmin, setNeedsAdmin] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancel = false;
    setLoading(true);
    setError(null);
    setNeedsAdmin(false);
    api<DigestPreview>("/api/digest/preview", { method: "POST", headers: adminHeaders(), body: "{}" })
      .then((value) => {
        if (!cancel) setPreview(value);
      })
      .catch((reason: unknown) => {
        if (cancel) return;
        if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
          setNeedsAdmin(true);
        } else {
          setError(reason instanceof Error ? reason.message : "Preview failed");
        }
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => {
      cancel = true;
    };
  }, [attempt]);

  if (loading) return <PageSkeleton />;
  if (needsAdmin) {
    return (
      <Page title="Digest">
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle><h2>Admin access required</h2></CardTitle>
            <CardDescription>
              Only admins can preview unpublished digests. If you have admin access, set the admin token in the desktop header and try again.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button asChild><Link to="/digests">View published digests</Link></Button>
            <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>Try again</Button>
          </CardContent>
        </Card>
      </Page>
    );
  }
  if (error || !preview) {
    return (
      <Page title="Digest">
        <ErrorState message={error ?? "No digest"} />
      </Page>
    );
  }
  return (
    <Page
      title="Digest"
      description={`Weekly London digest preview for ${preview.date}.`}
      actions={
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            void navigator.clipboard.writeText(`${preview.subject}\n\n${preview.text}`);
            toast.success("Digest copied to clipboard");
          }}
        >
          <Copy className="size-3.5" />
          Copy text
        </Button>
      }
    >
      <Card className="max-w-4xl">
        <CardHeader className="border-b border-border/60 pb-3">
          <CardTitle><h2>{preview.subject}</h2></CardTitle>
          <CardDescription>{preview.date}</CardDescription>
        </CardHeader>
        <CardContent>
          <pre className="whitespace-pre-wrap font-sans text-sm leading-6 text-muted-foreground">{preview.text}</pre>
        </CardContent>
      </Card>
    </Page>
  );
}
