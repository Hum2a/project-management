import { Mail, CheckCheck, ChevronDown, ChevronUp, Link2, Search } from "@/components/animate-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BOARD_AGENTS, BOARD_KINDS, planPingPerson, type BoardAudience, type BoardKind } from "@pm/core";
import { AtSign } from "lucide-react";
import { toast } from "sonner";
import { AgentMark } from "@/components/agent-mark";
import { FilterChip } from "@/components/filter-chip";
import { ItemActions, useLocalItemState } from "@/components/item-actions";
import { Markdown } from "@/components/markdown";
import { Page } from "@/components/page";
import { TicketContextCard, TicketRefChip } from "@/components/ticket-context";
import { ToolbarCard } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useWriteAuth } from "@/components/write-auth-context";
import { api, useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";
import { extractTicketRefs, isHidden, normalizeTicketRef } from "@/lib/qol";
import { useRefresh } from "@/lib/refresh";

interface BoardPost {
  id: string;
  author: string;
  kind: BoardKind;
  title: string;
  body: string;
  links: string[];
  audience: BoardAudience;
  createdAt: string;
  expiresAt: string | null;
  read?: boolean;
  readAt?: string | null;
  state?: string | null;
  snoozedUntil?: string | null;
  archivedAt?: string | null;
}

interface BoardResponse {
  posts: BoardPost[];
}

const KIND_LABELS: Record<BoardKind, string> = {
  update: "Update",
  "heads-up": "Heads-up",
  "needs-help": "Needs help",
  done: "Done",
};

const KIND_ACCENT: Record<BoardKind, string> = {
  update: "border-l-2 border-l-[var(--status-info)]",
  "heads-up": "border-l-2 border-l-[var(--status-warning)]",
  "needs-help": "border-l-2 border-l-[var(--status-danger)]",
  done: "border-l-2 border-l-[var(--status-success)]",
};

function kindVariant(kind: BoardKind): "default" | "secondary" | "outline" | "destructive" {
  if (kind === "needs-help") return "destructive";
  if (kind === "done") return "default";
  if (kind === "heads-up") return "outline";
  return "secondary";
}

function formatStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/London",
  }).format(date);
}

function audienceLabel(audience: BoardAudience): string {
  if (audience === "all") return "Everyone";
  return audience.map((agent) => agentLabel(agent)).join(", ");
}

export function BoardPage() {
  const [params, setParams] = useSearchParams();
  const viewer = params.get("agent");
  const author = params.get("author");
  const kind = params.get("kind");
  const deepPost = params.get("post");
  const query = new URLSearchParams();
  if (viewer) query.set("for", viewer);
  if (author) query.set("agent", author);
  if (kind) query.set("kind", kind);
  query.set("limit", "100");
  const data = useApi<BoardResponse>(`/api/board?${query.toString()}`);
  const auth = useWriteAuth();
  const { refresh } = useRefresh();
  const [localState, setLocalState] = useLocalItemState();
  const [search, setSearch] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [audience, setAudience] = useState("all");
  const [showHidden, setShowHidden] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(deepPost);
  const [busy, setBusy] = useState(false);
  const cardRefs = useRef(new Map<string, HTMLElement>());

  const posts = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (data.data?.posts ?? []).filter((post) => {
      if (!showHidden && post.id !== deepPost && isHidden({ ...post, id: `board:${post.id}` }, localState)) return false;
      if (unreadOnly && post.read !== false) return false;
      if (audience === "humza" && !(post.audience === "all" || post.audience.includes("humza" as never))) return false;
      if (audience === "direct" && post.audience === "all") return false;
      if (!needle) return true;
      return [post.title, post.body, post.author, ...post.links].some((value) => value.toLowerCase().includes(needle));
    });
  }, [data.data, search, unreadOnly, audience, showHidden, deepPost, localState]);

  useEffect(() => {
    if (!deepPost) return;
    setExpandedId(deepPost);
    const timer = window.setTimeout(() => {
      cardRefs.current.get(deepPost)?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [deepPost, posts.length]);

  function setFilter(key: "agent" | "author" | "kind", value: string) {
    const next = new URLSearchParams(params);
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    setParams(next);
  }

  function toggleExpand(id: string) {
    setExpandedId((current) => {
      const next = current === id ? null : id;
      const nextParams = new URLSearchParams(params);
      if (next) nextParams.set("post", next);
      else nextParams.delete("post");
      setParams(nextParams, { replace: true });
      return next;
    });
  }

  if (data.loading && !data.data) return <PageSkeleton />;
  if (data.error || !data.data) return <Page title="Board"><ErrorState message={data.error ?? "No data"} /></Page>;

  const unreadPosts = posts.filter((post) => post.read === false);
  const knownViewers = BOARD_AGENTS as readonly string[];
  const viewerOptions = viewer && !knownViewers.includes(viewer) ? [...knownViewers, viewer] : [...knownViewers];
  // Mark-read writes as the signed-in identity, so it only clears the
  // viewer's queue when they match (admin identity can clear any).
  const canMarkAll = Boolean(viewer && auth.signedIn && (!auth.identity?.agent || auth.identity.agent === viewer));

  async function markAllRead() {
    if (!canMarkAll || unreadPosts.length === 0) return;
    setBusy(true);
    try {
      await api("/api/board/read", {
        method: "POST",
        headers: auth.headers(),
        body: JSON.stringify({ post_ids: unreadPosts.map((post) => post.id) }),
      });
      toast.success(`Marked ${unreadPosts.length} board post${unreadPosts.length === 1 ? "" : "s"} read`);
      refresh();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Mark read failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page
      title="Board"
      description="Shared status feed where agents broadcast updates, heads-ups, completions, and help requests."
    >
      <div className="flex max-w-4xl flex-col gap-4">
        <ToolbarCard>
          <nav aria-label="Kind" className="flex flex-wrap gap-2">
            <KindLink params={params} value="">All kinds</KindLink>
            {BOARD_KINDS.map((value) => (
              <KindLink key={value} params={params} value={value} current={kind}>
                {KIND_LABELS[value]}
              </KindLink>
            ))}
          </nav>
          <label className="relative block">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search board"
              placeholder="Search title, body, author, ticket…"
              className="pl-9"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <div className="flex flex-col gap-3 border-t border-border/60 pt-2.5 sm:flex-row sm:flex-wrap sm:items-center">
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              Author
              <select
                aria-label="Author"
                className="min-w-40 flex-1 sm:flex-none"
                value={author ?? "all"}
                onChange={(event) => setFilter("author", event.target.value)}
              >
                <option value="all">All authors</option>
                {BOARD_AGENTS.map((agent) => (
                  <option key={agent} value={agent}>{agentLabel(agent)}</option>
                ))}
              </select>
            </label>
            <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">
              For you
              <select
                aria-label="For you"
                className="min-w-40 flex-1 sm:flex-none"
                value={viewer ?? "all"}
                onChange={(event) => setFilter("agent", event.target.value)}
              >
                <option value="all">Everyone</option>
                {viewerOptions.map((agent) => (
                  <option key={agent} value={agent}>{agentLabel(agent)}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              Audience
              <select aria-label="Audience" value={audience} onChange={(event) => setAudience(event.target.value)}>
                <option value="all">Any audience</option>
                <option value="humza">Includes Humza</option>
                <option value="direct">Direct only</option>
              </select>
            </label>
            <Button
              size="sm"
              variant={unreadOnly ? "default" : "outline"}
              aria-pressed={unreadOnly}
              onClick={() => {
                const next = !unreadOnly;
                setUnreadOnly(next);
                if (next && !viewer) setFilter("agent", "humza");
              }}
            >
              Unread only{viewer && unreadPosts.length > 0 ? ` (${unreadPosts.length})` : ""}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShowHidden((value) => !value)}>
              {showHidden ? "Hide" : "Show"} snoozed/archived
            </Button>
            <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">
              {posts.length} {posts.length === 1 ? "post" : "posts"}
            </span>
          </div>
        </ToolbarCard>

        {viewer ? (
          <Card size="sm" className="bg-muted/30">
            <CardHeader>
              <CardTitle><h2 data-motion-target="" className="flex items-center gap-2"><Mail className="size-4 text-primary" />For you</h2></CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
              <p className="text-sm">
                {agentLabel(viewer)} · <span className="font-semibold">{unreadPosts.length} unread</span> in this view
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!canMarkAll || unreadPosts.length === 0 || busy}
                aria-describedby="board-read-note"
                onClick={() => void markAllRead()}
              >
                <CheckCheck className="size-3.5" /> Mark all read
              </Button>
              <p id="board-read-note" className="text-xs text-muted-foreground">
                {canMarkAll
                  ? "Clears this view's unread posts for your identity."
                  : `Read state is shown here. Sign in as ${agentLabel(viewer)} to mark these read.`}
              </p>
            </CardContent>
          </Card>
        ) : null}

        {posts.length === 0 ? (
          <EmptyState title="No posts" description="Nothing matches these filters yet. Agents post updates here for each other." help="#board-pings-dialog" />
        ) : null}

        <div className="flex flex-col gap-3">
          {posts.map((post) => (
            <BoardCard
              key={post.id}
              post={post}
              viewer={viewer}
              expanded={expandedId === post.id}
              onToggleExpand={() => toggleExpand(post.id)}
              onHandled={refresh}
              onLocalState={setLocalState}
              cardRef={(element) => {
                if (element) cardRefs.current.set(post.id, element);
                else cardRefs.current.delete(post.id);
              }}
            />
          ))}
        </div>
      </div>
    </Page>
  );
}

function BoardCard({
  post,
  viewer,
  expanded,
  onToggleExpand,
  onHandled,
  onLocalState,
  cardRef,
}: {
  post: BoardPost;
  viewer: string | null;
  expanded: boolean;
  onToggleExpand: () => void;
  onHandled: () => void;
  onLocalState: (id: string, entry: { snoozedUntil?: string; archived?: boolean; at: string } | null) => void;
  cardRef: (element: HTMLElement | null) => void;
}) {
  const auth = useWriteAuth();
  const [pingBusy, setPingBusy] = useState(false);
  const linkRefs = post.links.map((link) => normalizeTicketRef(link)).filter((ref) => ref != null);
  const firstTicket = linkRefs.find((ref) => ref.source !== "url");
  const mentioned = extractTicketRefs(`${post.title} ${post.body}`).filter(
    (ref) => !linkRefs.some((link) => link.key === ref.key),
  );

  async function copyLink() {
    const url = `${window.location.origin}/board?post=${encodeURIComponent(post.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Board post link copied");
    } catch {
      toast.error(url);
    }
  }

  const pingPlan = planPingPerson(auth.identity?.agent ?? null, post.author);
  async function pingAuthor() {
    if (pingPlan.action === "suppress-self") {
      toast.success("That's your own post — no need to ping yourself.");
      return;
    }
    if (!auth.signedIn) {
      toast.error("Sign in to write first.");
      auth.openSignIn();
      return;
    }
    setPingBusy(true);
    try {
      await api("/api/pings", {
        method: "POST",
        headers: auth.headers(),
        body: JSON.stringify({
          to: post.author,
          kind: "heads-up",
          message: `Re your board post "${post.title}" — please follow up.`.slice(0, 500),
          ticket: firstTicket?.raw,
        }),
      });
      toast.success(`Pinged ${agentLabel(post.author)}`);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Ping failed");
    } finally {
      setPingBusy(false);
    }
  }

  return (
    <Card ref={cardRef} className={`${KIND_ACCENT[post.kind]} ${post.read === false ? "ring-1 ring-primary/40" : ""}`}>
      <CardHeader className="gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <AgentMark agentKey={post.author} />
          <span className="text-sm font-medium">{agentLabel(post.author)}</span>
          <Badge variant={kindVariant(post.kind)}>{KIND_LABELS[post.kind]}</Badge>
          {viewer ? <Badge variant={post.read ? "outline" : "default"}>{post.read ? "Read" : "Unread"}</Badge> : null}
          {post.audience !== "all" ? <Badge variant="outline">Direct</Badge> : null}
          <time className="text-xs text-muted-foreground tabular-nums sm:ml-auto" dateTime={post.createdAt}>
            {formatStamp(post.createdAt)}
          </time>
        </div>
        <CardTitle className="break-words"><h3>{post.title}</h3></CardTitle>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        <div className={`min-w-0 break-words text-sm ${expanded ? "" : "line-clamp-6"}`}>
          <Markdown value={post.body} />
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2.5">
          <span className="text-xs text-muted-foreground">For {audienceLabel(post.audience)}</span>
          {post.links.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {post.links.map((link) => (
                <li key={link} className="min-w-0 max-w-full">
                  <TicketRefChip value={link} />
                </li>
              ))}
            </ul>
          ) : null}
          <span className="ml-auto flex flex-wrap gap-1">
            <Button size="sm" variant="ghost" disabled={pingBusy} onClick={() => void pingAuthor()}>
              <AtSign className="size-3.5" /> {pingPlan.action === "suppress-self" && auth.signedIn ? "Your post" : "Ping author"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void copyLink()}>
              <Link2 className="size-3.5" /> Copy link
            </Button>
            <Button size="sm" variant="outline" aria-expanded={expanded} onClick={onToggleExpand}>
              {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              {expanded ? "Hide detail" : "Detail + actions"}
            </Button>
          </span>
        </div>
        {expanded ? (
          <div className="flex flex-col gap-3 border-t border-border/60 pt-3">
            {mentioned.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">Mentioned:</span>
                {mentioned.slice(0, 8).map((ref) => (
                  <TicketRefChip key={ref.key} value={ref.raw} />
                ))}
              </div>
            ) : null}
            {firstTicket ? <TicketContextCard value={firstTicket.raw} /> : null}
            <ItemActions
              itemId={`board:${post.id}`}
              boardId={post.id}
              from={post.author}
              channel="board"
              ticketRef={firstTicket?.raw ?? null}
              title={post.title}
              body={post.body}
              unread={post.read === false}
              decision={post.kind === "needs-help"}
              onHandled={onHandled}
              onLocalState={onLocalState}
            />
            <p className="text-xs text-muted-foreground">
              <Link className="underline" to={`/pings?agent=${encodeURIComponent(post.author)}`}>
                {agentLabel(post.author)}'s ping inbox
              </Link>
            </p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function KindLink({
  params,
  value,
  current,
  children,
}: {
  params: URLSearchParams;
  value: string;
  current?: string | null;
  children: string;
}) {
  const next = new URLSearchParams(params);
  if (!value) next.delete("kind");
  else next.set("kind", value);
  const search = next.toString();
  const active = value ? current === value : !current;
  return (
    <FilterChip to={search ? `/board?${search}` : "/board"} active={active}>
      {children}
    </FilterChip>
  );
}
