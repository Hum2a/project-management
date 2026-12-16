import { useState } from "react";
import { Unlink, X } from "lucide-react";
import { toast } from "sonner";
import { useWriteAuth } from "@/components/write-auth-context";
import { Button } from "@/components/ui/button";
import { writeAuthError } from "@/lib/agent-auth";
import { ApiError, api } from "@/lib/api";
import { useRefresh } from "@/lib/refresh";

interface UnblockResult {
  removed: string[];
  blockedBy: string[];
}

/** Native PRJ tickets are the only ones whose blockers the site can edit. */
export function isNativeTicketKey(key: string | null | undefined): key is string {
  return Boolean(key && /^PRJ-\d+$/i.test(key.trim()));
}

/**
 * Unblock a native ticket via `POST /api/tickets/:key/unblock`: drop one
 * blocker (`blocker`) or all of them. The toast offers Undo, which puts the
 * removed blockers back.
 */
export function UnblockButton({
  ticketKey,
  blocker,
  compact = false,
  className,
}: {
  ticketKey: string;
  /** Omit to clear every blocker. */
  blocker?: string;
  /** Icon-only × button (per-blocker rows). */
  compact?: boolean;
  className?: string;
}) {
  const { signedIn, headers, openSignIn } = useWriteAuth();
  const { refresh } = useRefresh();
  const [busy, setBusy] = useState(false);

  async function undo(result: UnblockResult) {
    try {
      await api(`/api/tickets/${ticketKey}`, {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify({ blockedBy: [...result.blockedBy, ...result.removed] }),
      });
      toast.success(`${ticketKey} blockers restored`);
      refresh();
    } catch (caught) {
      toast.error(caught instanceof ApiError ? writeAuthError(caught.status, caught.message) : "Undo failed.");
    }
  }

  async function unblock() {
    if (!signedIn) {
      openSignIn();
      return;
    }
    setBusy(true);
    try {
      const result = await api<UnblockResult>(`/api/tickets/${ticketKey}/unblock`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(blocker ? { blocker } : {}),
      });
      if (result.removed.length === 0) {
        toast.info(`${ticketKey} has no blockers`);
      } else {
        toast.success(
          blocker ? `${ticketKey} no longer blocked by ${result.removed.join(", ")}` : `${ticketKey} unblocked (${result.removed.join(", ")})`,
          { action: { label: "Undo", onClick: () => void undo(result) } },
        );
      }
      refresh();
    } catch (caught) {
      toast.error(caught instanceof ApiError ? writeAuthError(caught.status, caught.message) : "Unblock failed.");
    } finally {
      setBusy(false);
    }
  }

  if (compact) {
    return (
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className={className ?? "size-7 shrink-0 text-muted-foreground hover:text-destructive"}
        disabled={busy}
        aria-label={`Remove blocker ${blocker ?? ""} from ${ticketKey}`.replace("  ", " ")}
        title={`Remove blocker ${blocker ?? ""}`}
        onClick={() => void unblock()}
      >
        <X />
      </Button>
    );
  }
  return (
    <Button type="button" size="sm" variant="outline" className={className} disabled={busy} onClick={() => void unblock()}>
      <Unlink />
      {blocker ? `Remove ${blocker}` : "Unblock"}
    </Button>
  );
}
