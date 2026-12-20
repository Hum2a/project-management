import { Link, useSearchParams } from "react-router";
import { AgentMark } from "@/components/agent-mark";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { TimeTravelBar } from "@/components/time-travel-bar";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useSourcedApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";

interface HistoryIssue {
  id: string;
  identifier: string | null;
  title: string | null;
  stateName: string | null;
  stateType: string | null;
  agentKey: string | null;
  projectName: string | null;
  approximate: boolean;
}

interface HistoryView {
  at: string;
  note: string | null;
  total: number;
  totals: {
    created: number;
    completed: number;
    inFlight: number;
    inProgress: number;
    inReview: number;
    canceled: number;
    archived: number;
    deleted: number;
  };
  agents: { agentKey: string; done: number; wip: number }[];
  issues: HistoryIssue[];
}

function useHistory() {
  const [params] = useSearchParams();
  const at = params.get("at");
  const query = useSourcedApi<HistoryView>(at ? `/api/history?at=${encodeURIComponent(at)}` : null);
  return { at, ...query };
}

export function HistoricalOverview() {
  const { data, error, loading } = useHistory();
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Overview"><TimeTravelBar /><ErrorState message={error ?? "No data"} /></Page>;
  const at = encodeURIComponent(data.at);
  return (
    <Page title="Overview" description="Workspace state rebuilt from the event log.">
      <TimeTravelBar note={data.note} />
      <div className="bits-stagger grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Issues" value={data.totals.created} hint={`${data.totals.archived} archived · ${data.totals.deleted} deleted`} />
        <Stat label="Done" value={data.totals.completed} />
        <Stat label="In flight" value={data.totals.inFlight} hint={`${data.totals.inProgress} in progress · ${data.totals.inReview} in review`} />
        <Stat label="Canceled" value={data.totals.canceled} />
      </div>
      <p className="mt-3 text-sm">
        <Link className="underline" to={`/agents?at=${at}`}>Agents</Link>
        {" · "}
        <Link className="underline" to={`/issues?at=${at}`}>Issues</Link>
      </p>
    </Page>
  );
}

export function HistoricalAgents() {
  const { data, error, loading } = useHistory();
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Agents"><TimeTravelBar /><ErrorState message={error ?? "No data"} /></Page>;
  return (
    <Page title="Agents" description="Done and in-progress counts at the selected moment.">
      <TimeTravelBar note={data.note} />
      {data.agents.length === 0 ? <p className="text-muted-foreground">No attributed work at this moment.</p> : (
        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Agent</TableHead>
                <TableHead className="text-right">Done</TableHead>
                <TableHead className="text-right">WIP</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.agents.map((agent) => (
                <TableRow key={agent.agentKey}>
                  <TableCell>
                    <span className="flex items-center gap-2 font-medium">
                      <AgentMark agentKey={agent.agentKey} />
                      {agentLabel(agent.agentKey)}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{agent.done}</TableCell>
                  <TableCell className="text-right tabular-nums">{agent.wip}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Page>
  );
}

export function HistoricalIssues() {
  const { data, error, loading } = useHistory();
  if (loading) return <PageSkeleton />;
  if (error || !data) return <Page title="Issues"><TimeTravelBar /><ErrorState message={error ?? "No data"} /></Page>;
  return (
    <Page title="Issues" description={`${data.total} open in the archive at this moment.`}>
      <TimeTravelBar note={data.note} />
      {data.issues.length === 0 ? <p className="text-muted-foreground">No issues at this moment.</p> : (
        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Issue</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Agent</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.issues.map((issue) => (
                <TableRow key={issue.id}>
                  <TableCell>
                    <Link className="font-medium hover:underline" to={`/issues/${issue.identifier ?? issue.id}`}>
                      {issue.identifier ? `${issue.identifier} ` : ""}{issue.title ?? "Untitled"}
                    </Link>
                    {issue.projectName ? <p className="text-xs text-muted-foreground">{issue.projectName}</p> : null}
                  </TableCell>
                  <TableCell>
                    {issue.stateName ?? issue.stateType ?? "Unknown"}
                    {issue.approximate ? <span className="ml-1 text-xs text-muted-foreground">inferred</span> : null}
                  </TableCell>
                  <TableCell>{agentLabel(issue.agentKey)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {data.total > data.issues.length ? <p className="mt-2 text-sm text-muted-foreground">Showing {data.issues.length} of {data.total}.</p> : null}
    </Page>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded-xl border p-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
