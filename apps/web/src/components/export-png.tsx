import { useRef, useState, type ReactNode } from "react";
import { toPng } from "html-to-image";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function ExportPngButton({ target, filename }: { target: React.RefObject<HTMLElement | null>; filename: string }) {
  const [busy, setBusy] = useState(false);

  async function download() {
    const node = target.current;
    if (!node) return;
    setBusy(true);
    try {
      const backgroundColor = getComputedStyle(document.body).backgroundColor;
      const dataUrl = await toPng(node, { pixelRatio: 2, backgroundColor, cacheBust: true });
      const anchor = document.createElement("a");
      anchor.href = dataUrl;
      anchor.download = filename;
      anchor.click();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not export the image");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void download()}>
      {busy ? "Exporting…" : "Export PNG"}
    </Button>
  );
}

export function CaptureCard({ filename, children }: { filename: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="group/capture relative">
      <div className="absolute right-2 bottom-2 z-30 transition-opacity md:opacity-0 md:group-hover/capture:opacity-100 md:focus-within:opacity-100">
        <ExportPngButton target={ref} filename={filename} />
      </div>
      <div ref={ref} className="bg-background">
        {children}
      </div>
    </div>
  );
}
