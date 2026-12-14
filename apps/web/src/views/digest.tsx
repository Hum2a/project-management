import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";

interface DigestPreview {
  date: string;
  subject: string;
  text: string;
}

export function DigestPage() {
  const [preview, setPreview] = useState<DigestPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancel = false;
    const stored = sessionStorage.getItem("pm-admin-token");
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (stored) headers.authorization = `Bearer ${stored}`;
    api<DigestPreview>("/api/digest/preview", { method: "POST", headers, body: "{}" })
      .then((value) => {
        if (!cancel) setPreview(value);
      })
      .catch((reason: unknown) => {
        if (!cancel) setError(reason instanceof Error ? reason.message : "Preview failed");
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => {
      cancel = true;
    };
  }, []);

  if (loading) return <PageSkeleton />;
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
