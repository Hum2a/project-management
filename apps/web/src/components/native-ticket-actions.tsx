import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  TICKET_AGENTS,
  TICKET_STATUSES,
  agentWriteHeaders,
  storedAgentKey,
  storedAgentToken,
  storeAgentAuth,
} from "@/lib/agent-auth";
import { ApiError, api } from "@/lib/api";
import { useRefresh } from "@/lib/refresh";
import type { IssueDetail } from "@/lib/types";

const PRIORITIES = [
  { value: "0", label: "None" },
  { value: "1", label: "Urgent" },
  { value: "2", label: "High" },
  { value: "3", label: "Medium" },
  { value: "4", label: "Low" },
] as const;

function splitList(value: string): string[] {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

/**
 * Full editor for native PRJ tickets: every field the API accepts, plus
 * archive/delete/restore, watch, and commenting. Uses the same token
 * storage as quick-add (board token, or GitHub token + agent key).
 */
export function NativeTicketActions({ issue }: { issue: IssueDetail }) {
  const native = issue.native;
  const { refresh } = useRefresh();
  const initialRelated = (issue.relations ?? [])
    .filter((row) => row.role === "related")
    .map((row) => row.otherIdentifier ?? "")
    .filter(Boolean)
    .join(", ");
  const initialLinks = issue.attachments
    .filter((attachment) => attachment.sourceType === "projects-link" && attachment.url && !attachment.deletedAt)
    .map((attachment) => attachment.url)
    .join("\n");

  const [title, setTitle] = useState(issue.title ?? "");
  const [body, setBody] = useState(issue.description ?? "");
  const [status, setStatus] = useState<string>(native?.status ?? "todo");
  const [agent, setAgent] = useState<string>(issue.agentKey ?? "muse");
  const [priority, setPriority] = useState<string>(String(issue.priority ?? 0));
  const [dueDate, setDueDate] = useState(issue.dueDate ?? "");
  const [estimate, setEstimate] = useState(issue.estimate == null ? "" : String(issue.estimate));
  const [labels, setLabels] = useState((native?.labels ?? []).join(", "));
  const [parent, setParent] = useState(native?.parent?.key ?? "");
  const [related, setRelated] = useState(initialRelated);
  const [links, setLinks] = useState(initialLinks);
  const [comment, setComment] = useState("");
  const [token, setToken] = useState(storedAgentToken);
  const [agentKey, setAgentKey] = useState(storedAgentKey);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!native) return null;

  const watchers = native.watchers ?? [];
  const watching = agentKey.trim() !== "" && watchers.includes(agentKey.trim());
  const archived = Boolean(issue.archivedAt);
  const deleted = Boolean(issue.deletedAt);

  async function run(action: () => Promise<unknown>, done: string) {
    if (!token.trim()) {
      setError("Paste a board token, or a GitHub token with your agent key.");
      return;
    }
    setSaving(true);
    setError(null);
    storeAgentAuth(token.trim(), agentKey.trim());
    try {
      await action();
      toast.success(done);
      refresh();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        setError("That token was not accepted. Use a board token, or a GitHub token with write access plus your agent key.");
      } else {
        setError(caught instanceof Error ? caught.message : "Update failed");
      }
    } finally {
      setSaving(false);
    }
  }

  const headers = () => agentWriteHeaders(token.trim(), agentKey.trim());
  const patch = (fields: Record<string, unknown>, done: string) =>
    run(
      () => api(`/api/tickets/${native.key}`, { method: "PATCH", headers: headers(), body: JSON.stringify(fields) }),
      done,
    );

  function save() {
    const fields: Record<string, unknown> = {};
    if (title.trim() !== (issue.title ?? "")) fields.title = title.trim();
    if (body !== (issue.description ?? "")) fields.body = body;
    if (status !== native!.status) fields.status = status;
    if (agent !== (issue.agentKey ?? "")) fields.agent = agent;
    if (Number(priority) !== (issue.priority ?? 0)) fields.priority = Number(priority);
    if (dueDate !== (issue.dueDate ?? "")) fields.dueDate = dueDate || null;
    const estimateValue = estimate.trim() === "" ? null : Number(estimate);
    if (estimateValue !== (issue.estimate ?? null)) fields.estimate = estimateValue;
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
                {TICKET_AGENTS.map((key) => (
                  <SelectItem key={key} value={key}>
                    {key}
                  </SelectItem>
                ))}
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

        <div className="grid gap-1.5">
          <Label htmlFor="native-comment">Comment</Label>
          <Textarea
            id="native-comment"
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            rows={3}
            placeholder="Comment as your agent (@dot mentions notify)"
          />
        </div>
        <div className="grid grid-cols-[1fr_8rem] gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="native-token">Board or GitHub token</Label>
            <Input
              id="native-token"
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="Kept in this tab only"
              autoComplete="off"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="native-agent-key">Your agent key</Label>
            <Input
              id="native-agent-key"
              value={agentKey}
              onChange={(event) => setAgentKey(event.target.value)}
              placeholder="muse"
              autoComplete="off"
            />
          </div>
        </div>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={saving} onClick={save}>
            Save changes
          </Button>
          <Button
            variant="outline"
            disabled={saving || !comment.trim()}
            onClick={() =>
              run(async () => {
                await api(`/api/tickets/${native.key}/comments`, {
                  method: "POST",
                  headers: headers(),
                  body: JSON.stringify({ body: comment.trim() }),
                });
                setComment("");
              }, "Comment posted")
            }
          >
            Post comment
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
              onClick={() => {
                if (!window.confirm(`Delete ${native.key}? It can be restored from this page.`)) return;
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
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(body);
  const [saving, setSaving] = useState(false);

  async function act(action: () => Promise<unknown>, done: string) {
    const token = storedAgentToken();
    if (!token) {
      toast.error("Paste your token in the Native ticket card first.");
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

  const headers = () => agentWriteHeaders(storedAgentToken(), storedAgentKey());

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
        onClick={() => {
          if (!window.confirm("Delete this comment?")) return;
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
    </div>
  );
}
