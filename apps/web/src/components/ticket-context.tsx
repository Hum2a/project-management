import { ExternalLink } from "@/components/animate-ui";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowUpRight, Ban, CircleArrowRight, LoaderCircle } from "lucide-react";
import { AgentMark } from "@/components/agent-mark";
import { Markdown } from "@/components/markdown";
import { Badge } from "@/components/ui/badge";
import { agentLabel } from "@/lib/agents";
import {
  contextAction,
  normalizeTicketRef,
  parseTicketContext,
  type TicketContext,
  type TicketRef,
} from "@/lib/qol";

/** Normalised ticket chip: clean key, working Projects link, external link. */
export function TicketRefChip({ value, title }: { value: string; title?: string | null }) {
  const ref = normalizeTicketRef(value);
  if (!ref) return null;
  if (ref.source === "url") {
    return (
      <a
        className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted/40 px-2.5 py-0.5 text-xs hover:bg-accent"
        href={ref.externalHref ?? ref.raw}
        target="_blank"
        rel="noreferrer"
      >
        <span className="truncate">{ref.raw}</span>
        <ArrowUpRight className="size-3 shrink-0" />
      </a>
    );
  }
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1">
      <Link
        className="inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2.5 py-0.5 font-mono text-xs font-medium hover:bg-accent"
        to={ref.projectsHref}
        title={title ?? undefined}
      >
        {ref.key}
        {title ? <span className="max-w-56 truncate font-sans font-normal text-muted-foreground">{title}</span> : null}
      </Link>
      {ref.externalHref ? (
        <a
          className="inline-flex items-center gap-0.5 text-xs text-muted-foreground underline-offset-2 hover:underline"
          href={ref.externalHref}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${ref.key} in ${ref.externalLabel ?? "source"}`}
        >
          {ref.externalLabel}
          <ExternalLink className="size-3" />
        </a>
      ) : null}
    </span>
  );
}

// Module cache so expanding several cards about one ticket fetches once.
const contextCache = new Map<string, Promise<TicketContext | null>>();

export function fetchTicketContext(ref: TicketRef): Promise<TicketContext | null> {
  const cached = contextCache.get(ref.key);
  if (cached) return cached;
  const promise = (async () => {
    // Preferred: the context bundle. Today it only serves PRJ keys; the
    // backend is widening it, so try it for every ref and fall back to
    // the unified issue detail, which already covers Linear/GitHub.
    try {
      const response = await fetch(`/api/tickets/${encodeURIComponent(ref.contextKey)}/context`);
      if (response.ok) {
        const parsed = parseTicketContext(await response.json().catch(() => null), ref);
        if (parsed?.title) return parsed;
      }
    } catch {
      // Fall through to the issue detail.
    }
    try {
      const response = await fetch(`/api/issues/${encodeURIComponent(ref.issueKey)}`);
      if (!response.ok) return null;
      return parseTicketContext(await response.json().catch(() => null), ref);
    } catch {
      return null;
    }
  })();
  contextCache.set(ref.key, promise);
  return promise;
}

/**
 * Ticket context card: title/state/agent/project, blocked-by and
 * blocking-downstream with titles, and the suggested action. Fetched
 * lazily when a ping/inbox/board item is expanded.
 */
export function TicketContextCard({ value }: { value: string }) {
  const ref = normalizeTicketRef(value);
  const [context, setContext] = useState<TicketContext | null>(null);
  const [state, setState] = useState<"loading" | "done" | "missing">("loading");

  useEffect(() => {
    if (!ref || ref.source === "url") {
      setState("missing");
      return;
    }
    let cancelled = false;
    setState("loading");
    void fetchTicketContext(ref).then((result) => {
      if (cancelled) return;
      setContext(result);
      setState(result ? "done" : "missing");
    });
    return () => {
      cancelled = true;
    };
    // Deliberately partial deps (see Biome useExhaustiveDependencies warning): re-running on every identity change would loop/refetch.
  }, [ref?.key]);

  if (!ref) return null;
  if (state === "loading") {
    return (
      <p className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        <LoaderCircle className="size-3.5 animate-spin" /> Loading {ref.key} context…
      </p>
    );
  }
  if (state === "missing" || !context) {
    return (
      <p className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        No context found for <span className="font-mono font-medium">{ref.key}</span> — it may not be synced yet.{" "}
        <Link className="underline" to={ref.projectsHref}>
          Open in Projects
        </Link>
        {ref.externalHref ? (
          <>
            {" · "}
            <a className="underline" href={ref.externalHref} target="_blank" rel="noreferrer">
              Open in {ref.externalLabel}
            </a>
          </>
        ) : null}
      </p>
    );
  }

  const external = context.url && context.sourceKind !== "projects" ? context.url : ref.externalHref;
  const externalLabel = context.sourceKind === "github" ? "GitHub" : context.sourceKind === "linear" ? "Linear" : ref.externalLabel;

  return (
    <section aria-label={`Context for ${context.key}`} className="flex flex-col gap-2 rounded-lg border bg-muted/30 px-3 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Link to={ref.projectsHref} className="font-mono text-xs font-semibold hover:underline">
          {context.key}
        </Link>
        {context.state ? <Badge variant="outline">{context.state}</Badge> : null}
        {context.priority && context.priority !== "normal" ? (
          <Badge variant={context.priority === "urgent" ? "destructive" : "secondary"}>{context.priority}</Badge>
        ) : null}
        {context.blocked ? (
          <Badge variant="destructive">
            <Ban className="size-3" /> Blocked
          </Badge>
        ) : null}
        {context.project ? <span className="max-w-44 truncate text-xs text-muted-foreground">{context.project}</span> : null}
        {context.agent ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <AgentMark agentKey={context.agent} className="size-4 text-[8px]" />
            {agentLabel(context.agent)}
          </span>
        ) : null}
        <span className="ml-auto flex flex-wrap gap-2 text-xs">
          <Link className="underline-offset-2 hover:underline" to={ref.projectsHref}>
            Projects
          </Link>
          {external ? (
            <a className="inline-flex items-center gap-0.5 underline-offset-2 hover:underline" href={external} target="_blank" rel="noreferrer">
              {externalLabel ?? "Source"}
              <ExternalLink className="size-3" />
            </a>
          ) : null}
        </span>
      </div>
      {context.title ? (
        <Link to={ref.projectsHref} className="min-w-0 text-sm font-medium break-words hover:underline">
          {context.title}
        </Link>
      ) : null}
      {context.blockedReason ? <p className="text-xs text-muted-foreground">{context.blockedReason}</p> : null}
      {context.blocks.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">
            Blocking {context.blocks.length} downstream ticket{context.blocks.length === 1 ? "" : "s"}
          </p>
          <ul className="flex flex-col gap-1">
            {context.blocks.map((entry) => (
              <li key={entry.ref.key} className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                <CircleArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                <TicketRefChip value={entry.ref.raw} />
                {entry.title ? <span className="min-w-0 flex-1 truncate">{entry.title}</span> : null}
                {entry.state ? <Badge variant="outline">{entry.state}</Badge> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {context.blockedBy.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">Blocked by</p>
          <ul className="flex flex-col gap-1">
            {context.blockedBy.map((entry) => (
              <li key={entry.ref.key} className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                <Ban className="size-3.5 shrink-0 text-muted-foreground" />
                <TicketRefChip value={entry.ref.raw} />
                {entry.title ? <span className="min-w-0 flex-1 truncate">{entry.title}</span> : null}
                {entry.state ? <Badge variant="outline">{entry.state}</Badge> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="rounded-md bg-background/60 px-2.5 py-1.5 text-xs">
        <span className="font-medium">Action: </span>
        {contextAction(context)}
      </p>
      {context.description ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Ticket description</summary>
          <div className="mt-2 min-w-0 break-words">
            <Markdown value={context.description.slice(0, 4000)} />
          </div>
        </details>
      ) : null}
    </section>
  );
}
