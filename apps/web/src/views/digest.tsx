import { useEffect, useState } from "react";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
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
    <Page title="Digest" description={`Weekly London digest for ${preview.date}.`}>
      <h2 className="text-base font-medium">{preview.subject}</h2>
      <pre className="whitespace-pre-wrap text-sm text-muted-foreground">{preview.text}</pre>
    </Page>
  );
}
