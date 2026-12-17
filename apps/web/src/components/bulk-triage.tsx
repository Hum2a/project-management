import { TicketTypePicker } from "@/components/ticket-type-picker";
import { Archive } from "@/components/animate-ui";
import { useMemo, useState, type MouseEvent } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { ToolbarCard } from "@/components/ui-kit";
import { SignInPrompt, useWriteAuth } from "@/components/write-auth-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TICKET_AGENTS, TICKET_STATUSES } from "@/lib/agent-auth";
import { api } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
import { bulkPatchBody, selectionOf } from "@/lib/desk";
import { useRefresh } from "@/lib/refresh";
import type { IssueItem } from "@/lib/types";

/** Selection checkbox shared by list, table, board and mobile cards. */
export function IssueSelectCheckbox({
  issue,
  checked,
  onToggle,
}: {
  issue: IssueItem;
  checked: boolean;
  onToggle: (event: MouseEvent<HTMLInputElement>) => void;
}) {
  const native = issue.sourceKind === "projects";
  return (
    <input
      type="checkbox"
      className="size-4 shrink-0 accent-primary"
      checked={checked}
      aria-label={`Select ${issue.displayId ?? issue.identifier ?? issue.title ?? "issue"}${native ? "" : " (not a native ticket; bulk actions skip it)"}`}
      title={native ? undefined : "Not a native PRJ ticket — bulk actions only apply to native tickets"}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(event);
      }}
      onChange={() => undefined}
    />
  );
}

interface BulkResult {
  updated: string[];
  failed: { key: string; error: string }[];
}

/**
 * Bulk triage bar (PRJ-619): one shared patch for the selected native
 * tickets via POST /api/tickets/bulk, per-key failures reported in place.
 */
export function BulkTriageBar({
  issues,
  selectedIds,
  onClear,
  onSelectAll,
}: {
  issues: IssueItem[];
  selectedIds: ReadonlySet<string>;
  onClear: () => void;
  onSelectAll: () => void;
}) {
  const auth = useWriteAuth();
  const { refresh } = useRefresh();
  const [ticketType, setTicketType] = useState("");
  const [status, setStatus] = useState("");
  const [agent, setAgent] = useState("");
  const [priority, setPriority] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [addLabels, setAddLabels] = useState("");
  const [removeLabels, setRemoveLabels] = useState("");
  const [archive, setArchive] = useState(false);
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BulkResult | null>(null);

  const selection = useMemo(() => selectionOf(issues, selectedIds), [issues, selectedIds]);
  const keys = [...selection.keys];
  const hasChange = Boolean(ticketType || status || agent || priority || dueDate || addLabels.trim() || removeLabels.trim() || archive);
  const allSelected = issues.length > 0 && issues.every((issue) => selectedIds.has(issue.id));

  if (selectedIds.size === 0) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <label className="inline-flex min-h-8 cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={false}
            aria-label="Select all on this page"
            onChange={onSelectAll}
          />
          Select all on this page
        </label>
        <span>Tick native PRJ tickets (shift-click for a range) to bulk-triage them.</span>
      </div>
    );
  }

  async function apply() {
    if (!auth.signedIn) {
      toast.error("Sign in to write first — one sign-in covers bulk triage.");
      auth.openSignIn();
      return;
    }
    if (archive && !confirmingArchive) {
      setConfirmingArchive(true);
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const body = bulkPatchBody(keys, {
        type: ticketType || undefined,
        status: status || undefined,
        agent: agent || undefined,
        priority: priority || undefined,
        dueDate: dueDate || undefined,
        addLabels,
        removeLabels,
        archived: archive ? true : undefined,
      });
      const outcome = await api<BulkResult>("/api/tickets/bulk", {
        method: "POST",
        headers: auth.headers(),
        body: JSON.stringify(body),
      });
      setResult(outcome);
      if (outcome.updated.length > 0) {
        toast.success(`Updated ${outcome.updated.length} ticket${outcome.updated.length === 1 ? "" : "s"}`);
      }
      if (outcome.failed.length > 0) {
        toast.error(`${outcome.failed.length} ticket${outcome.failed.length === 1 ? "" : "s"} failed — see the bulk bar`);
      }
      refresh();
      if (outcome.failed.length === 0) {
        setConfirmingArchive(false);
        onClear();
      }
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Bulk update failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ToolbarCard>
      <div className="flex flex-wrap items-center gap-2">
        <Badge className="tabular-nums">
          {keys.length} native ticket{keys.length === 1 ? "" : "s"} selected
        </Badge>
        {selection.skipped > 0 ? (
          <Badge variant="outline" className="tabular-nums">
            {selection.skipped} non-native skipped
          </Badge>
        ) : null}
        {keys.length > 50 ? <Badge variant="destructive">Bulk applies to the first 50</Badge> : null}
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={allSelected}
            aria-label="Select all on this page"
            onChange={onSelectAll}
          />
          Select all on this page
        </label>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onClear}>
          <X className="size-3.5" />
          Clear selection
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <TicketTypePicker mode="bulk" value={ticketType} onChange={setTicketType} />
        <select aria-label="Bulk status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">Set status…</option>
          {TICKET_STATUSES.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </select>
        <select aria-label="Bulk assign agent" value={agent} onChange={(event) => setAgent(event.target.value)}>
          <option value="">Assign agent…</option>
          {TICKET_AGENTS.map((key) => (
            <option key={key} value={key}>
              {agentLabel(key)}
            </option>
          ))}
        </select>
        <select aria-label="Bulk priority" value={priority} onChange={(event) => setPriority(event.target.value)}>
          <option value="">Set priority…</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
          <option value="none">None</option>
        </select>
        <Input
          type="date"
          aria-label="Bulk due date"
          className="w-40"
          value={dueDate}
          onChange={(event) => setDueDate(event.target.value)}
        />
        <Input
          aria-label="Bulk add labels"
          placeholder="Add labels (comma separated)"
          className="min-w-44 flex-1 sm:max-w-56"
          value={addLabels}
          onChange={(event) => setAddLabels(event.target.value)}
        />
        <Input
          aria-label="Bulk remove labels"
          placeholder="Remove labels"
          className="min-w-36 flex-1 sm:max-w-48"
          value={removeLabels}
          onChange={(event) => setRemoveLabels(event.target.value)}
        />
        <label className="inline-flex min-h-8 cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={archive}
            onChange={(event) => {
              setArchive(event.target.checked);
              setConfirmingArchive(false);
            }}
          />
          <Archive className="size-3.5" />
          Archive
        </label>
      </div>

      <SignInPrompt action="bulk-triage tickets" />

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={archive ? "destructive" : "default"}
          disabled={busy || keys.length === 0 || !hasChange}
          onClick={() => void apply()}
        >
          {busy
            ? "Applying…"
            : archive && !confirmingArchive
              ? `Archive ${Math.min(keys.length, 50)} tickets…`
              : archive
                ? `Confirm archive of ${Math.min(keys.length, 50)} tickets`
                : `Apply to ${Math.min(keys.length, 50)} ticket${keys.length === 1 ? "" : "s"}`}
        </Button>
        {confirmingArchive ? (
          <Button size="sm" variant="ghost" onClick={() => setConfirmingArchive(false)}>
            Keep them
          </Button>
        ) : null}
        <span className="text-xs text-muted-foreground">
          {keys.length === 0
            ? "Selection has no native PRJ tickets — bulk actions cannot touch Linear/GitHub rows."
            : "Audit entries land on each ticket; failures are listed per key."}
        </span>
      </div>

      {result && result.failed.length > 0 ? (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p className="font-medium">
            {result.updated.length} updated, {result.failed.length} failed:
          </p>
          <ul className="mt-1 flex flex-col gap-0.5 text-muted-foreground">
            {result.failed.map((failure) => (
              <li key={failure.key}>
                <span className="font-mono text-xs">{failure.key}</span> — {failure.error}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </ToolbarCard>
  );
}
