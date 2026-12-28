import { AgentSelectItems } from "@/components/agent-options";
import { TicketTypePicker } from "@/components/ticket-type-picker";
import {
  DEFAULT_TICKET_TYPE,
  TICKET_COMPLEXITY_OPTIONS,
  TICKET_DIFFICULTY_OPTIONS,
  TICKET_TSHIRT_SIZE_OPTIONS,
  TICKET_UNCERTAINTY_OPTIONS,
} from "@pm/core";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TICKET_AGENTS, TICKET_PRIORITIES, TICKET_STATUSES, writeAuthError } from "@/lib/agent-auth";
import { SignInPrompt, useWriteAuth } from "@/components/write-auth-context";
import { ApiError, api } from "@/lib/api";
import { useRefresh } from "@/lib/refresh";
import type { IssueDetail } from "@/lib/types";

const PRIORITIES = TICKET_PRIORITIES;

function splitList(value: string): string[] {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

/**
 * Full editor for native PRJ tickets: description, labels, relations, links,
 * archive/delete/restore and watch. Quick triage and commenting live in
 * TicketQuickActions/QuickComment; auth is the unified sign-in (PRJ-621).
 */
export function NativeTicketActions({ issue }: { issue: IssueDetail }) {
  const native = issue.native;
  const { refresh } = useRefresh();
  const { requestConfirm, confirmDialog } = useConfirmDialog();
  const initialRelated = (issue.relations ?? [])
    .filter((row) => row.role === "related")
    .map((row) => row.otherIdentifier ?? "")
    .filter(Boolean)
    .join(", ");
  const initialLinks = issue.attachments
    .filter((attachment) => attachment.sourceType === "projects-link" && attachment.url && !attachment.deletedAt)
    .map((attachment) => attachment.url)
    .join("\n");

  const [ticketType, setTicketType] = useState<string>(issue.type ?? DEFAULT_TICKET_TYPE);
  const [title, setTitle] = useState(issue.title ?? "");
  const [body, setBody] = useState(issue.description ?? "");
  const [status, setStatus] = useState<string>(native?.status ?? "todo");
  const [agent, setAgent] = useState<string>(issue.agentKey ?? "muse");
  const [priority, setPriority] = useState<string>(String(issue.priority ?? 0));
  const [dueDate, setDueDate] = useState(issue.dueDate ?? "");
  const [estimate, setEstimate] = useState(issue.estimate == null ? "" : String(issue.estimate));
  const [difficulty, setDifficulty] = useState<string>(issue.difficulty ?? "none");
  const [tShirtSize, setTShirtSize] = useState<string>(issue.tShirtSize ?? "none");
  const [estimatedHours, setEstimatedHours] = useState(issue.estimatedHours == null ? "" : String(issue.estimatedHours));
  const [actualHours, setActualHours] = useState(issue.actualHours == null ? "" : String(issue.actualHours));
  const [complexity, setComplexity] = useState<string>(issue.complexity ?? "none");
  const [uncertainty, setUncertainty] = useState<string>(issue.uncertainty ?? "none");
  const [effortNotes, setEffortNotes] = useState(issue.effortNotes ?? "");
  const [labels, setLabels] = useState((native?.labels ?? []).join(", "));
  const [parent, setParent] = useState(native?.parent?.key ?? "");
  const [related, setRelated] = useState(initialRelated);
  const [links, setLinks] = useState(initialLinks);
  const { signedIn, headers: authHeaders, openSignIn, identity } = useWriteAuth();
  const agentKey = identity?.agent ?? "";
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!native) return null;

  const watchers = native.watchers ?? [];
  const watching = agentKey.trim() !== "" && watchers.includes(agentKey.trim());
  const archived = Boolean(issue.archivedAt);
  const deleted = Boolean(issue.deletedAt);

  async function run(action: () => Promise<unknown>, done: string) {
    if (!signedIn) {
      setError("Sign in to write first — one sign-in covers every form.");
      openSignIn();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await action();
      toast.success(done);
      refresh();
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(writeAuthError(caught.status, caught.message));
      } else {
        setError(caught instanceof Error ? caught.message : "Update failed");
      }
    } finally {
      setSaving(false);
    }
  }

  const headers = () => authHeaders();
  const patch = (fields: Record<string, unknown>, done: string) =>
    run(
      () => api(`/api/tickets/${native.key}`, { method: "PATCH", headers: headers(), body: JSON.stringify(fields) }),
      done,
    );

  function save() {
    const fields: Record<string, unknown> = {};
    if (title.trim() !== (issue.title ?? "")) fields.title = title.trim();
    if (body !== (issue.description ?? "")) fields.body = body;
    if (ticketType !== (issue.type ?? DEFAULT_TICKET_TYPE)) fields.type = ticketType;
    if (status !== native!.status) fields.status = status;
    if (agent !== (issue.agentKey ?? "")) fields.agent = agent;
    if (Number(priority) !== (issue.priority ?? 0)) fields.priority = Number(priority);
    if (dueDate !== (issue.dueDate ?? "")) fields.dueDate = dueDate || null;
    const estimateValue = estimate.trim() === "" ? null : Number(estimate);
    if (estimateValue !== (issue.estimate ?? null)) fields.estimate = estimateValue;
    const difficultyValue = difficulty === "none" ? null : difficulty;
    if (difficultyValue !== (issue.difficulty ?? null)) fields.difficulty = difficultyValue;
    const sizeValue = tShirtSize === "none" ? null : tShirtSize;
    if (sizeValue !== (issue.tShirtSize ?? null)) fields.tShirtSize = sizeValue;
    const estHoursValue = estimatedHours.trim() === "" ? null : Number(estimatedHours);
    if (estHoursValue !== (issue.estimatedHours ?? null)) fields.estimatedHours = estHoursValue;
    const actHoursValue = actualHours.trim() === "" ? null : Number(actualHours);
    if (actHoursValue !== (issue.actualHours ?? null)) fields.actualHours = actHoursValue;
    const complexityValue = complexity === "none" ? null : complexity;
    if (complexityValue !== (issue.complexity ?? null)) fields.complexity = complexityValue;
    const uncertaintyValue = uncertainty === "none" ? null : uncertainty;
    if (uncertaintyValue !== (issue.uncertainty ?? null)) fields.uncertainty = uncertaintyValue;
    const notesValue = effortNotes.trim() === "" ? null : effortNotes.trim();
    if (notesValue !== (issue.effortNotes ?? null)) fields.effortNotes = notesValue;
    if (splitList(labels).join(",") !== (native!.labels ?? []).join(",")) fields.labels = splitList(labels);
    if (parent.trim() !== (native!.parent?.key ?? "")) fields.parent = parent.trim() || null;
    if (splitList(related).join(",") !== splitList(initialRelated).join(",")) fields.related = splitList(related);
    const linkList = links.split("\n").map((line) => line.trim()).filter(Boolean);
    if (linkList.join("\n") !== initialLinks) fields.links = linkList;
    if (Object.keys(fields).length === 0) {
      setError("Nothing changed yet.");
      return;
    }
    void patch(fields, `${native!.key} updated`);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Native ticket</CardTitle>
        <CardDescription>
          Created by {native.creatorAgent ?? "unknown"}
          {native.creatorLogin ? ` (${native.creatorLogin})` : ""}
          {native.originUrl ? (
            <>
              {" · imported from "}
              <a className="underline" href={native.originUrl} target="_blank" rel="noreferrer">
                {native.originRepo && native.originNumber != null
                  ? `${native.originRepo}#${native.originNumber}`
                  : native.originIdentifier ?? "original"}
              </a>
            </>
          ) : null}
          {archived ? " · archived" : ""}
          {deleted ? " · deleted" : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {native.parent || (native.children?.length ?? 0) > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            {native.parent ? (
              <span>
                Parent{" "}
                <Link className="text-primary hover:underline" to={`/issues/${encodeURIComponent(native.parent.key)}`}>
                  {native.parent.key}
                </Link>
              </span>
            ) : null}
            {(native.children ?? []).map((child) => (
              <Badge key={child.id} variant="outline" asChild>
                <Link to={`/issues/${encodeURIComponent(child.key)}`}>{child.key}</Link>
              </Badge>
            ))}
            {(native.children?.length ?? 0) > 0 ? <span className="text-muted-foreground">sub-tickets</span> : null}
          </div>
        ) : null}

        <div className="grid gap-1.5">
          <Label htmlFor="native-title">Title</Label>
          <Input id="native-title" value={title} onChange={(event) => setTitle(event.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label>Ticket type (required)</Label>
          <TicketTypePicker value={ticketType} onChange={setTicketType} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="native-body">Body (markdown)</Label>
          <Textarea id="native-body" value={body} onChange={(event) => setBody(event.target.value)} rows={4} />
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="grid gap-1.5">
            <Label>Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger aria-label="Ticket status">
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
          </div>
          <div className="grid gap-1.5">
            <Label>Agent</Label>
            <Select value={agent} onValueChange={setAgent}>
              <SelectTrigger aria-label="Ticket agent">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <AgentSelectItems agents={TICKET_AGENTS} />
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label>Priority</Label>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger aria-label="Ticket priority">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRIORITIES.map((row) => (
                  <SelectItem key={row.value} value={row.value}>
                    {row.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="native-estimate">Estimate</Label>
            <Input
              id="native-estimate"
              type="number"
              min={0}
              max={1000}
              value={estimate}
              onChange={(event) => setEstimate(event.target.value)}
              placeholder="points"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="native-due">Due date</Label>
            <Input id="native-due" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="native-labels">Labels</Label>
            <Input
              id="native-labels"
              value={labels}
              onChange={(event) => setLabels(event.target.value)}
              placeholder="bug, ui"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="native-parent">Parent</Label>
            <Input
              id="native-parent"
              value={parent}
              onChange={(event) => setParent(event.target.value)}
              placeholder="PRJ-1"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="native-related">Related</Label>
            <Input
              id="native-related"
              value={related}
              onChange={(event) => setRelated(event.target.value)}
              placeholder="PRJ-2, MUD-12"
            />
          </div>
        </div>

        <div className="bits-stagger grid gap-3 rounded-lg border bg-muted/20 p-3">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Effort &amp; sizing</span>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="grid gap-1.5">
              <Label>Difficulty</Label>
              <Select value={difficulty} onValueChange={setDifficulty}>
                <SelectTrigger aria-label="Ticket difficulty">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unset</SelectItem>
                  {TICKET_DIFFICULTY_OPTIONS.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Size</Label>
              <Select value={tShirtSize} onValueChange={setTShirtSize}>
                <SelectTrigger aria-label="Ticket size">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unset</SelectItem>
                  {TICKET_TSHIRT_SIZE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Complexity</Label>
              <Select value={complexity} onValueChange={setComplexity}>
                <SelectTrigger aria-label="Ticket complexity">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unset</SelectItem>
                  {TICKET_COMPLEXITY_OPTIONS.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Uncertainty</Label>
              <Select value={uncertainty} onValueChange={setUncertainty}>
                <SelectTrigger aria-label="Ticket uncertainty">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unset</SelectItem>
                  {TICKET_UNCERTAINTY_OPTIONS.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="native-est-hours">Est. hours</Label>
              <Input
                id="native-est-hours"
                type="number"
                min={0}
                max={10000}
                step="0.25"
                value={estimatedHours}
                onChange={(event) => setEstimatedHours(event.target.value)}
                placeholder="e.g. 4"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="native-actual-hours">Actual hours</Label>
              <Input
                id="native-actual-hours"
                type="number"
                min={0}
                max={10000}
                step="0.25"
                value={actualHours}
                onChange={(event) => setActualHours(event.target.value)}
                placeholder="e.g. 3.5"
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="native-effort-notes">Effort notes</Label>
            <Input
              id="native-effort-notes"
              value={effortNotes}
              onChange={(event) => setEffortNotes(event.target.value)}
              maxLength={500}
              placeholder="Assumptions, unknowns, risks, prerequisites…"
            />
          </div>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="native-links">Links (one URL per line)</Label>
          <Textarea
            id="native-links"
            value={links}
            onChange={(event) => setLinks(event.target.value)}
            rows={2}
            placeholder="https://github.com/Hum2a/project-management/pull/170"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Watchers:</span>
          {watchers.length === 0 ? <span className="text-muted-foreground">none</span> : null}
          {watchers.map((watcher) => (
            <Badge key={watcher} variant="secondary">{watcher}</Badge>
          ))}
          <Button
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={() =>
              run(
                () => api(`/api/tickets/${native.key}/watch`, { method: watching ? "DELETE" : "POST", headers: headers() }),
                watching ? `Stopped watching ${native.key}` : `Watching ${native.key}`,
              )
            }
          >
            {watching ? "Unwatch" : "Watch"}
          </Button>
        </div>

        <SignInPrompt action="edit this ticket" />
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={saving} onClick={save}>
            Save changes
          </Button>
          {deleted || archived ? (
            <Button
              variant="outline"
              disabled={saving}
              onClick={() =>
                run(
                  () => api(`/api/tickets/${native.key}/restore`, { method: "POST", headers: headers() }),
                  `${native.key} restored`,
                )
              }
            >
              Restore
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => void patch({ archived: true }, `${native.key} archived`)}
            >
              Archive
            </Button>
          )}
          {!deleted ? (
            <Button
              variant="destructive"
              disabled={saving}
              onClick={async () => {
                const confirmed = await requestConfirm({
                  title: `Delete ${native.key}?`,
                  description: "It can be restored from this page.",
                  confirmLabel: "Delete ticket",
                  destructive: true,
                });
                if (!confirmed) return;
                void run(
                  () => api(`/api/tickets/${native.key}`, { method: "DELETE", headers: headers() }),
                  `${native.key} deleted`,
                );
              }}
            >
              Delete
            </Button>
          ) : null}
        </div>
      </CardContent>
      {confirmDialog}
    </Card>
  );
}

/** Edit/delete buttons under your own native comments. */
export function NativeCommentActions({
  ticketKey,
  commentId,
  body,
}: {
  ticketKey: string;
  commentId: string;
  body: string;
}) {
  const { refresh } = useRefresh();
  const { signedIn, headers: authHeaders, openSignIn } = useWriteAuth();
  const { requestConfirm, confirmDialog } = useConfirmDialog();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(body);
  const [saving, setSaving] = useState(false);

  async function act(action: () => Promise<unknown>, done: string) {
    if (!signedIn) {
      openSignIn();
      return;
    }
    setSaving(true);
    try {
      await action();
      toast.success(done);
      setEditing(false);
      refresh();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Comment update failed");
    } finally {
      setSaving(false);
    }
  }

  const headers = () => authHeaders();

  if (editing) {
    return (
      <div className="mt-1 grid gap-2">
        <Textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} aria-label="Edit comment" />
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={saving || !draft.trim()}
            onClick={() =>
              act(
                () =>
                  api(`/api/tickets/${ticketKey}/comments/${encodeURIComponent(commentId)}`, {
                    method: "PATCH",
                    headers: headers(),
                    body: JSON.stringify({ body: draft.trim() }),
                  }),
                "Comment edited",
              )
            }
          >
            Save comment
          </Button>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-1 flex gap-2">
      <Button size="sm" variant="ghost" disabled={saving} onClick={() => { setDraft(body); setEditing(true); }}>
        Edit
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={saving}
        onClick={async () => {
          const confirmed = await requestConfirm({
            title: "Delete comment?",
            description: "This comment will be removed from the ticket.",
            confirmLabel: "Delete comment",
            destructive: true,
          });
          if (!confirmed) return;
          void act(
            () =>
              api(`/api/tickets/${ticketKey}/comments/${encodeURIComponent(commentId)}`, {
                method: "DELETE",
                headers: headers(),
              }),
            "Comment deleted",
          );
        }}
      >
        Delete comment
      </Button>
      {confirmDialog}
    </div>
  );
}
