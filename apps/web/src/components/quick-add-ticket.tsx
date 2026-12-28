import {
  TICKET_COMPLEXITY_OPTIONS,
  TICKET_DIFFICULTY_OPTIONS,
  TICKET_TSHIRT_SIZE_OPTIONS,
  TICKET_UNCERTAINTY_OPTIONS,
} from "@pm/core";
import { AgentSelectItems } from "@/components/agent-options";
import { TicketTypePicker } from "@/components/ticket-type-picker";
import { Plus as PlusIcon } from "@/components/animate-ui";
import { useState } from "react";
import { useNavigate } from "react-router";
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
import { TICKET_AGENTS, TICKET_STATUSES, writeAuthError } from "@/lib/agent-auth";
import { SignInPrompt, useWriteAuth } from "@/components/write-auth-context";
import { ApiError, api, useApi } from "@/lib/api";
import type { MetaResponse } from "@/lib/types";
import type { SwarmOverviewResponse, SwarmResponse } from "@/lib/swarm";
import { agentLabel } from "@/lib/agents";
import { TICKET_WORKFLOWS, suggestWorkflowAgent, workflowBody } from "@/lib/ticket-workflows";

interface CreatedTicket {
  key: string;
  url: string;
}

/**
 * Quick-add for native PRJ tickets. Uses the unified write sign-in
 * (PRJ-621); on mobile it opens as a bottom sheet (PRJ-623).
 */
export function QuickAddTicket({
  projectId,
  projectName,
  fab = false,
}: {
  projectId?: string;
  projectName?: string | null;
  fab?: boolean;
}) {
  const { signedIn, headers, openSignIn, defaultAgent } = useWriteAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  // PRJ-614: project picker data loads lazily when the dialog opens.
  const meta = useApi<MetaResponse>(open ? "/api/meta?include=projects" : null);
  const [ticketType, setTicketType] = useState("");
  const [title, setTitle] = useState("");
  const [agent, setAgent] = useState<string | null>(null);
  const effectiveAgent = agent ?? (TICKET_AGENTS.includes(defaultAgent as (typeof TICKET_AGENTS)[number]) ? defaultAgent : "muse");
  const [project, setProject] = useState<string>(projectId ?? "none");
  const [status, setStatus] = useState<string>("todo");
  const [priority, setPriority] = useState<string>("0");
  const [blockedBy, setBlockedBy] = useState("");
  const [labels, setLabels] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [estimate, setEstimate] = useState("");
  const [difficulty, setDifficulty] = useState("none");
  const [tShirtSize, setTShirtSize] = useState("none");
  const [estimatedHours, setEstimatedHours] = useState("");
  const [complexity, setComplexity] = useState("none");
  const [uncertainty, setUncertainty] = useState("none");
  const [effortNotes, setEffortNotes] = useState("");
  const [body, setBody] = useState("");
  const workflow = TICKET_WORKFLOWS.find((item) => item.type === ticketType);
  const overview = useApi<SwarmOverviewResponse>(open && workflow ? "/api/swarm/overview" : null);
  const restriction = useApi<SwarmResponse>(
    open && workflow && project !== "none" ? `/api/swarm?project=${encodeURIComponent(project)}&limit=1` : null,
  );
  const projectRules = restriction.data?.project.id === project ? restriction.data.restriction : null;
  const suggestion = workflow && overview.data && !overview.error && !restriction.error &&
    (project === "none" || projectRules)
    ? suggestWorkflowAgent(
        workflow,
        new Map(overview.data.agents.map((row) => [row.key, row.counts.assigned])),
        TICKET_AGENTS,
        projectRules?.allowedAgents ?? [],
      )
    : undefined;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!title.trim()) {
      setError("Title is required.");
      return;
    }
    if (!ticketType) {
      setError("Choose a ticket type.");
      return;
    }
    if (!signedIn) {
      setError("Sign in to write first — one sign-in covers every form.");
      openSignIn();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const refs = blockedBy.split(",").map((ref) => ref.trim()).filter(Boolean);
      const ticket = await api<CreatedTicket>("/api/tickets", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          type: ticketType,
          title: title.trim(),
          agent: effectiveAgent,
          project: project === "none" ? undefined : project,
          status,
          priority: Number(priority),
          body: body.trim() || undefined,
          blockedBy: refs.length ? refs : undefined,
          labels: labels.split(",").map((label) => label.trim()).filter(Boolean).length
            ? labels.split(",").map((label) => label.trim()).filter(Boolean)
            : undefined,
          dueDate: dueDate || undefined,
          estimate: estimate.trim() ? Number(estimate) : undefined,
          difficulty: difficulty === "none" ? undefined : difficulty,
          tShirtSize: tShirtSize === "none" ? undefined : tShirtSize,
          estimatedHours: estimatedHours.trim() ? Number(estimatedHours) : undefined,
          complexity: complexity === "none" ? undefined : complexity,
          uncertainty: uncertainty === "none" ? undefined : uncertainty,
          effortNotes: effortNotes.trim() || undefined,
        }),
      });
      toast.success(`Created ${ticket.key}`);
      setOpen(false);
      setTitle("");
      setTicketType("");
      setBody("");
      setBlockedBy("");
      setEstimate("");
      setDifficulty("none");
      setTShirtSize("none");
      setEstimatedHours("");
      setComplexity("none");
      setUncertainty("none");
      setEffortNotes("");
      navigate(`/issues/${ticket.key}`);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(writeAuthError(caught.status, caught.message));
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
        {fab ? (
          <Button
            size="icon"
            aria-label="New ticket"
            data-spark="" className="bits-star-border fixed right-4 bottom-20 z-40 size-14 rounded-full shadow-lg"
          >
            <PlusIcon className="size-6" />
          </Button>
        ) : (
          <Button size="sm" className="bits-star-border" data-spark="">
            <PlusIcon /> New ticket
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[92dvh] overflow-y-auto max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New native ticket</DialogTitle>
          <DialogDescription>
            Creates a PRJ ticket{projectName ? ` in ${projectName}` : ""}. Enter a title and choose a type. The assigned agent gets a board update.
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
          <div className="grid gap-1.5">
            <Label>Ticket type (required)</Label>
            <TicketTypePicker value={ticketType} onChange={setTicketType} />
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Ticket templates">
            {TICKET_WORKFLOWS.map((item) => (
              <Button
                key={item.type}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setTicketType(item.type);
                  setBody((current) => workflowBody(item, current));
                }}
              >
                {item.label}
              </Button>
            ))}
          </div>
          {ticketType === "approval" ? (
            <p className="text-sm text-muted-foreground">
              Use a pull request for code changes. Merge or deploy only with explicit approval or recorded prior authorisation.
              Record the decision and its reference on the ticket.
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Agent</Label>
              <Select value={effectiveAgent} onValueChange={setAgent}>
                <SelectTrigger aria-label="Agent">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <AgentSelectItems agents={TICKET_AGENTS} />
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
          {workflow ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
              {suggestion ? (
                <>
                  <span>Suggested for this workflow: {agentLabel(suggestion)}</span>
                  {suggestion !== effectiveAgent ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => setAgent(suggestion)}>
                      Use suggestion
                    </Button>
                  ) : null}
                </>
              ) : overview.loading || restriction.loading ? (
                <span>Checking workload and project access…</span>
              ) : (
                <span>Agent suggestion unavailable. Choose an agent above.</span>
              )}
            </div>
          ) : null}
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
          <details className="rounded-lg border bg-muted/20 p-3 transition-all duration-[var(--motion-base)] open:bg-muted/30">
            <summary className="cursor-pointer text-sm font-medium select-none transition-colors duration-[var(--motion-fast)] hover:text-foreground">
              Effort &amp; sizing (optional)
            </summary>
            <div className="bits-stagger mt-3 grid gap-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="grid gap-1.5">
                  <Label>Difficulty</Label>
                  <Select value={difficulty} onValueChange={setDifficulty}>
                    <SelectTrigger aria-label="Difficulty">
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
                    <SelectTrigger aria-label="T-shirt size">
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
                  <Label htmlFor="quick-add-est-hours">Est. hours</Label>
                  <Input
                    id="quick-add-est-hours"
                    type="number"
                    min={0}
                    max={10000}
                    step="0.25"
                    value={estimatedHours}
                    onChange={(event) => setEstimatedHours(event.target.value)}
                    placeholder="e.g. 2.5"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label>Complexity</Label>
                  <Select value={complexity} onValueChange={setComplexity}>
                    <SelectTrigger aria-label="Complexity">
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
                    <SelectTrigger aria-label="Uncertainty">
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
                  <Label htmlFor="quick-add-points">Story points</Label>
                  <Input
                    id="quick-add-points"
                    type="number"
                    min={0}
                    max={1000}
                    value={estimate}
                    onChange={(event) => setEstimate(event.target.value)}
                    placeholder="points"
                  />
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="quick-add-effort-notes">Effort notes</Label>
                <Input
                  id="quick-add-effort-notes"
                  value={effortNotes}
                  onChange={(event) => setEffortNotes(event.target.value)}
                  maxLength={500}
                  placeholder="Why this effort? Unknowns, risks, prerequisites…"
                />
              </div>
            </div>
          </details>
          <div className="grid gap-1.5">
            <Label htmlFor="quick-add-body">Body (markdown)</Label>
            <Textarea id="quick-add-body" value={body} onChange={(event) => setBody(event.target.value)} rows={4} />
          </div>
          <SignInPrompt action="create tickets" />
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
