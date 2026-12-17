import { Copy as ClipboardCopy, Link2, Send } from "@/components/animate-ui";
import { useState } from "react";
import { toast } from "sonner";
import { SignInPrompt, useWriteAuth } from "@/components/write-auth-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TICKET_AGENTS, TICKET_PRIORITIES, TICKET_STATUSES, writeAuthError } from "@/lib/agent-auth";
import { agentLabel } from "@/lib/agents";
import { ApiError, api } from "@/lib/api";
import { useRefresh } from "@/lib/refresh";
import { planPingPerson } from "@/lib/item-actions";
import { AttachButton } from "@/components/ticket-attachments";
import { attachmentProblem, formatBytes, uploadAttachment } from "@/lib/attachments";
import { Paperclip, X } from "lucide-react";
import { ticketAgentPrompt } from "@/lib/ticket-prompt";
import type { IssueDetail } from "@/lib/types";

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error("Copy failed — your browser blocked clipboard access.");
  }
}

/**
 * Quick triage for native tickets (PRJ-620): status/agent/priority PATCH
 * immediately with optimistic update + rollback, copy link / agent prompt,
 * and ping the assignee. Full editor stays below for everything else.
 */
export function TicketQuickActions({ issue }: { issue: IssueDetail }) {
  const native = issue.native;
  const { signedIn, headers, openSignIn, identity } = useWriteAuth();
  const { refresh } = useRefresh();
  const [status, setStatus] = useState(native?.status ?? "todo");
  const [agent, setAgent] = useState(issue.agentKey ?? "muse");
  const [priority, setPriority] = useState(String(issue.priority ?? 0));
  const [busy, setBusy] = useState(false);
  if (!native) return null;

  async function patch(field: string, value: unknown, apply: () => void, rollback: () => void, label: string) {
    if (!signedIn) {
      openSignIn();
      return;
    }
    apply();
    setBusy(true);
    try {
      await api(`/api/tickets/${native!.key}`, {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify({ [field]: value }),
      });
      toast.success(`${native!.key} ${label}`);
      refresh();
    } catch (caught) {
      rollback();
      toast.error(
        caught instanceof ApiError ? writeAuthError(caught.status, caught.message) : "Update failed — rolled back.",
      );
    } finally {
      setBusy(false);
    }
  }

  const ticketUrl = `${window.location.origin}/issues/${native.key}`;
  const links = issue.attachments
    .filter((attachment) => attachment.url && !attachment.deletedAt && !attachment.file)
    .map((attachment) => attachment.url as string);

  async function pingAssignee() {
    if (planPingPerson(identity?.agent ?? null, agent).action === "suppress-self") {
      toast.success("That's you — no need to ping yourself.");
      return;
    }
    if (!signedIn) {
      openSignIn();
      return;
    }
    setBusy(true);
    try {
      await api("/api/pings", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          to: agent,
          kind: "heads-up",
          message: `Please look at ${native!.key}: ${issue.title ?? ""}`.slice(0, 500),
          ticket: native!.key,
        }),
      });
      toast.success(`Ping sent to ${agentLabel(agent)}`);
    } catch (caught) {
      toast.error(caught instanceof ApiError ? writeAuthError(caught.status, caught.message) : "Ping failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-testid="ticket-quick-actions">
      <CardHeader>
        <CardTitle>Quick actions</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
            Status
            <Select
              value={status}
              disabled={busy}
              onValueChange={(value) =>
                void patch("status", value, () => setStatus(value), () => setStatus(status), `→ ${value}`)
              }
            >
              <SelectTrigger aria-label="Quick status" className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TICKET_STATUSES.map((row) => (
                  <SelectItem key={row.value} value={row.value}>
                    {row.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
            Agent
            <Select
              value={agent}
              disabled={busy}
              onValueChange={(value) =>
                void patch("agent", value, () => setAgent(value), () => setAgent(agent), `assigned to ${value}`)
              }
            >
              <SelectTrigger aria-label="Quick agent" className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TICKET_AGENTS.map((key) => (
                  <SelectItem key={key} value={key}>
                    {agentLabel(key)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
            Priority
            <Select
              value={priority}
              disabled={busy}
              onValueChange={(value) =>
                void patch(
                  "priority",
                  Number(value),
                  () => setPriority(value),
                  () => setPriority(priority),
                  `priority ${value}`,
                )
              }
            >
              <SelectTrigger aria-label="Quick priority" className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TICKET_PRIORITIES.map((row) => (
                  <SelectItem key={row.value} value={row.value}>
                    {row.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" className="min-h-11" onClick={() => void copyText(ticketUrl, "Ticket link copied")}>
            <Link2 className="size-3.5" /> Copy link
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="min-h-11"
            onClick={() =>
              void copyText(
                ticketAgentPrompt({
                  key: native.key,
                  title: issue.title,
                  body: issue.description,
                  agent,
                  status,
                  priority: Number(priority),
                  url: ticketUrl,
                  links,
                }),
                "Agent prompt copied — paste it into an agent session",
              )
            }
          >
            <ClipboardCopy className="size-3.5" /> Copy as agent prompt
          </Button>
          <Button size="sm" variant="outline" className="min-h-11" disabled={busy} onClick={() => void pingAssignee()}>
            <Send className="size-3.5" /> Send to assignee
          </Button>
        </div>
        <SignInPrompt action="triage this ticket" />
      </CardContent>
    </Card>
  );
}

/** Compact comment composer beside the Comments heading (PRJ-620/623). */
export function QuickComment({ ticketKey }: { ticketKey: string }) {
  const { signedIn, headers, openSignIn } = useWriteAuth();
  const { refresh } = useRefresh();
  const [body, setBody] = useState("");
  const [staged, setStaged] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

  function stage(files: File[]) {
    for (const file of files) {
      const problem = attachmentProblem(file);
      if (problem) {
        toast.error(problem);
        return;
      }
    }
    setStaged((current) => [...current, ...files]);
  }

  async function submit() {
    if (!body.trim() && staged.length === 0) return;
    if (!signedIn) {
      openSignIn();
      return;
    }
    setBusy(true);
    try {
      const comment = await api<{ id: string }>(`/api/tickets/${ticketKey}/comments`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ body: body.trim() || "Attached files:" }),
      });
      for (const file of staged) {
        await uploadAttachment(ticketKey, file, headers(), comment.id);
      }
      setBody("");
      setStaged([]);
      toast.success(staged.length > 0 ? "Comment posted with attachments" : "Comment posted");
      refresh();
    } catch (caught) {
      toast.error(caught instanceof ApiError ? writeAuthError(caught.status, caught.message) : "Comment failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-2" data-testid="quick-comment">
      <Textarea
        aria-label="Add a comment"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        rows={2}
        placeholder="Add a comment… (@dot mentions notify)"
      />
      {staged.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" data-testid="staged-attachments">
          {staged.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex items-center gap-1 rounded-md border bg-muted/20 px-2 py-1 text-xs">
              <Paperclip className="size-3" />
              <span className="max-w-40 truncate">{file.name}</span>
              <span className="text-muted-foreground tabular-nums">{formatBytes(file.size)}</span>
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                className="min-h-6 min-w-6"
                onClick={() => setStaged((current) => current.filter((_, i) => i !== index))}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" className="min-h-11" disabled={busy || (!body.trim() && staged.length === 0)} onClick={() => void submit()}>
          {busy ? "Posting…" : "Post comment"}
        </Button>
        <AttachButton ticketKey={ticketKey} onFiles={stage} label="Attach" />
        {!signedIn ? (
          <Button size="sm" variant="ghost" className="min-h-11" onClick={openSignIn}>
            Sign in to write
          </Button>
        ) : null}
      </div>
    </div>
  );
}
