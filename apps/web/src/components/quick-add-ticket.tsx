import { useState } from "react";
import { useNavigate } from "react-router";
import { PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
import { ApiError, api, useApi } from "@/lib/api";
import type { MetaResponse } from "@/lib/types";

interface CreatedTicket {
  key: string;
  url: string;
}

/**
 * Quick-add for native PRJ tickets. Writes need a board token, or a GitHub
 * token (write access to Hum2a/project-management) plus the agent key; both
 * are kept in session storage only, like the admin token.
 */
export function QuickAddTicket({ projectId, projectName }: { projectId?: string; projectName?: string | null }) {
  const navigate = useNavigate();
  const meta = useApi<MetaResponse>("/api/meta");
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [agent, setAgent] = useState<string>("muse");
  const [project, setProject] = useState<string>(projectId ?? "none");
  const [status, setStatus] = useState<string>("todo");
  const [priority, setPriority] = useState<string>("0");
  const [blockedBy, setBlockedBy] = useState("");
  const [labels, setLabels] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [body, setBody] = useState("");
  const [token, setToken] = useState(storedAgentToken);
  const [agentKey, setAgentKey] = useState(storedAgentKey);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!title.trim()) {
      setError("Title is required.");
      return;
    }
    if (!token.trim()) {
      setError("Paste a board token, or a GitHub token with your agent key below.");
      return;
    }
    setSaving(true);
    setError(null);
    storeAgentAuth(token.trim(), agentKey.trim());
    try {
      const refs = blockedBy.split(",").map((ref) => ref.trim()).filter(Boolean);
      const ticket = await api<CreatedTicket>("/api/tickets", {
        method: "POST",
        headers: agentWriteHeaders(token.trim(), agentKey.trim()),
        body: JSON.stringify({
          title: title.trim(),
          agent,
          project: project === "none" ? undefined : project,
          status,
          priority: Number(priority),
          body: body.trim() || undefined,
          blockedBy: refs.length ? refs : undefined,
          labels: labels.split(",").map((label) => label.trim()).filter(Boolean).length
            ? labels.split(",").map((label) => label.trim()).filter(Boolean)
            : undefined,
          dueDate: dueDate || undefined,
        }),
      });
      toast.success(`Created ${ticket.key}`);
      setOpen(false);
      setTitle("");
      setBody("");
      setBlockedBy("");
      navigate(`/issues/${ticket.key}`);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        setError("That token was not accepted. Use a board token, or a GitHub token for a user with write access to Hum2a/project-management plus your agent key.");
      } else {
        setError(caught instanceof Error ? caught.message : "Create failed");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <PlusIcon /> New ticket
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New native ticket</DialogTitle>
          <DialogDescription>
            Creates a PRJ ticket{projectName ? ` in ${projectName}` : ""}. Only the title is required; the assigned
            agent gets a board update.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="quick-add-title">Title</Label>
            <Input
              id="quick-add-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="What needs doing?"
              autoFocus
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Agent</Label>
              <Select value={agent} onValueChange={setAgent}>
                <SelectTrigger aria-label="Agent">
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
              <Label>Project</Label>
              <Select value={project} onValueChange={setProject}>
                <SelectTrigger aria-label="Project">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No project</SelectItem>
                  {(meta.data?.projects ?? []).map((row) => (
                    <SelectItem key={row.id} value={row.id}>
                      {row.name ?? row.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Status</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger aria-label="Status">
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
              <Label>Priority</Label>
              <Select value={priority} onValueChange={setPriority}>
                <SelectTrigger aria-label="Priority">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">None</SelectItem>
                  <SelectItem value="1">Urgent</SelectItem>
                  <SelectItem value="2">High</SelectItem>
                  <SelectItem value="3">Medium</SelectItem>
                  <SelectItem value="4">Low</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="quick-add-blocked-by">Blocked by</Label>
            <Input
              id="quick-add-blocked-by"
              value={blockedBy}
              onChange={(event) => setBlockedBy(event.target.value)}
              placeholder="MUD-12, PRJ-1, Hum2a/playground#12"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="quick-add-labels">Labels</Label>
              <Input
                id="quick-add-labels"
                value={labels}
                onChange={(event) => setLabels(event.target.value)}
                placeholder="bug, ui"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="quick-add-due">Due date</Label>
              <Input
                id="quick-add-due"
                type="date"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="quick-add-body">Body (markdown)</Label>
            <Textarea id="quick-add-body" value={body} onChange={(event) => setBody(event.target.value)} rows={4} />
          </div>
          <div className="grid grid-cols-[1fr_8rem] gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="quick-add-token">Board or GitHub token</Label>
              <Input
                id="quick-add-token"
                type="password"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="Kept in this tab only"
                autoComplete="off"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="quick-add-agent-key">Your agent key</Label>
              <Input
                id="quick-add-agent-key"
                value={agentKey}
                onChange={(event) => setAgentKey(event.target.value)}
                placeholder="muse"
                autoComplete="off"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Board tokens name their agent. A GitHub token needs write access to Hum2a/project-management and your
            agent key beside it.
          </p>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? "Creating…" : "Create ticket"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
