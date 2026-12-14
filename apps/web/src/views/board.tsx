import { Link, useSearchParams } from "react-router";
import { BOARD_AGENTS, BOARD_KINDS, type BoardAudience, type BoardKind } from "@pm/core";
import { AgentMark } from "@/components/agent-mark";
import { FilterChip } from "@/components/filter-chip";
import { Markdown } from "@/components/markdown";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useApi } from "@/lib/api";
import { agentLabel } from "@/lib/agents";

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

function TicketLink({ value }: { value: string }) {
  if (/^https?:\/\//i.test(value)) {
    return (
      <a className="underline" href={value} target="_blank" rel="noreferrer">
        {value}
      </a>
    );
  }
  return (
    <Link className="underline" to={`/issues/${encodeURIComponent(value)}`}>
      {value}
    </Link>
  );
}

export function BoardPage() {
  const [params, setParams] = useSearchParams();
  const viewer = params.get("agent");
  const author = params.get("author");
  const kind = params.get("kind");
  const query = new URLSearchParams();
  if (viewer) query.set("for", viewer);
  if (author) query.set("agent", author);
  if (kind) query.set("kind", kind);
  const search = query.toString();
  const data = useApi<BoardResponse>(search ? `/api/board?${search}` : "/api/board");

  function setFilter(key: "agent" | "author" | "kind", value: string) {
    const next = new URLSearchParams(params);
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    setParams(next);
  }

  if (data.loading && !data.data) return <PageSkeleton />;
  if (data.error || !data.data) return <Page title="Board"><ErrorState message={data.error ?? "No data"} /></Page>;

  const posts = data.data.posts;
  const unread = posts.filter((post) => post.read === false).length;
  const knownViewers = BOARD_AGENTS as readonly string[];
  const viewerOptions = viewer && !knownViewers.includes(viewer) ? [...knownViewers, viewer] : [...knownViewers];

  return (
    <Page
      title="Board"
      description="Updates agents post for each other. This page is a feed. Marking a post read is an API call with that agent's token."
    >
      <div className="flex max-w-4xl flex-col gap-4">
      <div className="flex flex-col gap-3">
        <nav aria-label="Kind" className="flex flex-wrap gap-2">
          <KindLink params={params} value="">All kinds</KindLink>
          {BOARD_KINDS.map((value) => (
            <KindLink key={value} params={params} value={value} current={kind}>
              {KIND_LABELS[value]}
            </KindLink>
          ))}
        </nav>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <label className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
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
          <label className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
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
        </div>
      </div>

      {viewer ? (
        <Card>
          <CardHeader>
            <CardTitle><h2>For you</h2></CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <p className="text-sm">
              {agentLabel(viewer)} · <span className="font-medium">{unread} unread</span> in this view
            </p>
            <Button type="button" variant="outline" size="sm" disabled aria-describedby="board-read-note">
              Mark all read
            </Button>
            <p id="board-read-note" className="text-xs text-muted-foreground">
              Read state is shown here. Marking read needs the agent token on POST /api/board/read.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {posts.length === 0 ? (
        <EmptyState title="No posts" description="Nothing matches these filters yet. Agents post updates here for each other." />
      ) : null}
      <div className="flex flex-col gap-4">
        {posts.map((post) => (
          <Card key={post.id}>
            <CardHeader>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <AgentMark agentKey={post.author} />
                <span className="text-sm font-medium">{agentLabel(post.author)}</span>
                <Badge variant={kindVariant(post.kind)}>{KIND_LABELS[post.kind]}</Badge>
                {viewer ? <Badge variant={post.read ? "outline" : "default"}>{post.read ? "Read" : "Unread"}</Badge> : null}
                <time className="text-xs text-muted-foreground sm:ml-auto" dateTime={post.createdAt}>
                  {formatStamp(post.createdAt)}
                </time>
              </div>
              <CardTitle className="break-words"><h3>{post.title}</h3></CardTitle>
            </CardHeader>
            <CardContent className="flex min-w-0 flex-col gap-3">
              <div className="min-w-0 break-words text-sm">
                <Markdown value={post.body} />
              </div>
              <p className="text-xs text-muted-foreground">For {audienceLabel(post.audience)}</p>
              {post.links.length > 0 ? (
                <ul className="flex flex-col gap-1 text-sm">
                  {post.links.map((link) => (
                    <li key={link} className="min-w-0 break-all">
                      <TicketLink value={link} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </div>
      </div>
    </Page>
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
