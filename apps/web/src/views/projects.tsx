import { PixelMark, projectSeed, spotlight } from "@/components/react-bits";
import {
  Calendar,
  CircleCheckBig as CheckCircle2,
  FolderOpen as FolderKanban,
  Layers,
  Play as PlayCircle,
  Search,
  Star,
  TriangleAlert,
} from "@/components/animate-ui";
import { useMemo, useState } from "react";
import { pushPreference, usePreferenceRefresh } from "@/lib/preferences-sync";
import { Link, useSearchParams } from "react-router";
import { AgentMark } from "@/components/agent-mark";
import { FilterChip } from "@/components/filter-chip";
import { CollapsibleSection } from "@/components/collapsible-section";
import { Page } from "@/components/page";
import { QuickAddTicket } from "@/components/quick-add-ticket";
import { KpiCard, StatusDot, ToolbarCard, type StatusTone } from "@/components/ui-kit";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { useApi, useSourcedApi } from "@/lib/api";
import { categoriesForProject, normalizeCategoriesResponse } from "@/lib/categories";
import { agentLabel } from "@/lib/agents";
import { PROJECT_FAVOURITES_KEY, filterProjects, readFavourites, type ProjectChip, type ProjectSort } from "@/lib/desk";
import { formatWhen, percent } from "@/lib/format";
import type { ProjectRow } from "@/lib/types";
import { cn } from "@/lib/utils";

function projectTone(state: string | null): StatusTone {
  const s = (state ?? "").toLowerCase();
  if (s.includes("complete") || s.includes("done")) return "success";
  if (s.includes("start") || s.includes("progress") || s.includes("active")) return "info";
  if (s.includes("cancel") || s.includes("pause")) return "danger";
  return "neutral";
}

function projectProgress(project: ProjectRow): number {
  const ratio = project.issueCount === 0 ? 0 : percent(project.completedCount, project.issueCount);
  return project.progress == null ? ratio : project.progress <= 1 ? Math.round(project.progress * 100) : Math.round(project.progress);
}

const CHIPS: { value: ProjectChip; label: string }[] = [
  { value: "open", label: "Has open work" },
  { value: "active30", label: "Active last 30 days" },
  { value: "attention", label: "Needs attention" },
  { value: "hideEmpty", label: "Hide empty" },
  { value: "favourites", label: "Favourites" },
];

const SORTS: { value: ProjectSort; label: string }[] = [
  { value: "issues", label: "Sort: Most issues" },
  { value: "open", label: "Sort: Most open" },
  { value: "blocked", label: "Sort: Most blocked" },
  { value: "activity", label: "Sort: Last activity" },
  { value: "progress", label: "Sort: Highest progress" },
  { value: "name", label: "Sort: Name" },
];

export function ProjectsPage() {
  const { data, error, loading } = useSourcedApi<{ projects: ProjectRow[] }>("/api/projects");
  // PRJ-708 category badges/grouping; a missing categories API just hides them.
  const categoriesQuery = useApi<unknown>("/api/categories");
  const categories = useMemo(
    () => normalizeCategoriesResponse(categoriesQuery.data ?? { categories: [] }).categories.filter((c) => !c.archived),
    [categoriesQuery.data],
  );
  const [params, setParams] = useSearchParams();
  const [favourites, setFavourites] = useState<string[]>(() => readFavourites(typeof localStorage === "undefined" ? null : localStorage));

  const search = params.get("q") ?? "";
  const stateFilter = params.get("state") ?? "all";
  const agentFilter = params.get("agent") ?? "all";
  const sortBy = (SORTS.some((sort) => sort.value === params.get("sort")) ? params.get("sort") : "issues") as ProjectSort;
  const chips = useMemo(
    () => new Set((params.get("show") ?? "").split(",").filter((chip): chip is ProjectChip => CHIPS.some((entry) => entry.value === chip))),
    [params],
  );

  const projects = useMemo(() => data?.projects ?? [], [data]);
  const states = useMemo(
    () => [...new Set(projects.map((project) => project.state).filter((value): value is string => Boolean(value)))].sort(),
    [projects],
  );
  const agents = useMemo(
    () =>
      [
        ...new Set(
          projects
            .flatMap((project) => (project.topAgents ?? []).map((entry) => entry.agentKey))
            .filter((key): key is string => Boolean(key)),
        ),
      ].sort(),
    [projects],
  );
  const favouriteSet = useMemo(() => new Set(favourites), [favourites]);
  const categoryFilter = params.get("category") ?? "";
  const groupByCategory = params.get("group") === "categories" && !categoryFilter;
  const activeCategory = categories.find((category) => category.id === categoryFilter);
  const filtered = useMemo(() => {
    const base = filterProjects(projects, {
      query: search,
      state: stateFilter,
      agent: agentFilter,
      chips,
      favourites: favouriteSet,
      sort: sortBy,
    });
    if (!categoryFilter) return base;
    const filed = new Set(categories.find((c) => c.id === categoryFilter)?.projectIds ?? []);
    return base.filter((project) => filed.has(project.id));
  }, [projects, search, stateFilter, agentFilter, chips, favouriteSet, sortBy, categoryFilter, categories]);
  const categorySections = useMemo(() => {
    if (!groupByCategory) return [];
    const sections = categories
      .map((category) => ({
        category,
        projects: filtered.filter((project) => category.projectIds.includes(project.id)),
      }))
      .filter((section) => section.projects.length > 0);
    const uncategorised = filtered.filter((project) => categoriesForProject(categories, project.id).length === 0);
    return uncategorised.length > 0 ? [...sections, { category: null, projects: uncategorised }] : sections;
  }, [groupByCategory, categories, filtered]);
  const favouriteProjects = filtered.filter((project) => favouriteSet.has(project.id));
  const restProjects = filtered.filter((project) => !favouriteSet.has(project.id));

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  }

  const hasFilters = Boolean(search || stateFilter !== "all" || agentFilter !== "all" || chips.size || categoryFilter);

  function clearFilters() {
    const next = new URLSearchParams(params);
    for (const key of ["q", "state", "agent", "show", "category"]) next.delete(key);
    setParams(next, { replace: true });
  }

  function chipHref(chip: ProjectChip): string {
    const next = new URLSearchParams(params);
    const active = new Set(chips);
    if (active.has(chip)) active.delete(chip);
    else active.add(chip);
    if (active.size === 0) next.delete("show");
    else next.set("show", [...active].join(","));
    const query = next.toString();
    return query ? `/projects?${query}` : "/projects";
  }

  usePreferenceRefresh("projectFavourites", () => setFavourites(readFavourites(typeof localStorage === "undefined" ? null : localStorage)));

  function toggleFavourite(id: string) {
    const next = favourites.includes(id) ? favourites.filter((entry) => entry !== id) : [...favourites, id];
    setFavourites(next);
    try {
      localStorage.setItem(PROJECT_FAVOURITES_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable; favourites still work for this visit.
    }
    // Shared with agents: POST/DELETE /api/projects/:id/favourite edit the same list.
    pushPreference("projectFavourites", next);
  }

  if (loading) return <PageSkeleton />;
  if (error || !data)
    return (
      <Page title="Projects">
        <ErrorState message={error ?? "No data"} />
      </Page>
    );

  const totalIssues = projects.reduce((sum, p) => sum + p.issueCount, 0);
  const totalDone = projects.reduce((sum, p) => sum + p.completedCount, 0);
  const totalStarted = projects.reduce((sum, p) => sum + p.startedCount, 0);
  const totalOpen = projects.reduce((sum, p) => sum + (p.openCount ?? 0), 0);
  const attentionCount = projects.filter((p) => p.needsAttention).length;
  const overallPct = totalIssues === 0 ? 0 : percent(totalDone, totalIssues);

  const card = (project: ProjectRow) => {
    const linear = projectProgress(project);
    const remaining = Math.max(0, project.issueCount - project.completedCount);
    const tone = projectTone(project.state);
    const pinned = favouriteSet.has(project.id);
    return (
      <div key={project.id} className="group relative min-w-0">
        <Card
          onPointerMove={spotlight}
          collapseLabel={project.name ?? "project"}
          collapseReserve="4.5rem"
          overlay={
            <Link
              to={`/projects/${project.id}`}
              data-card-link=""
              aria-label={project.name ?? "Open project"}
              className="absolute inset-0 z-10 rounded-xl focus-visible:outline-none"
            >
              {project.state ? <span className="sr-only">{project.state}</span> : null}
            </Link>
          }
          style={{ "--tile-hue": projectSeed(project.id) % 360 } as React.CSSProperties}
          className="bits-project bits-spotlight h-full transition-all hover:bg-accent/30 hover:ring-ring/40"
        >
            <CardHeader className="gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <PixelMark id={project.id} />
                  <StatusDot tone={tone} />
                  <CardTitle className="min-w-0 flex-1 truncate group-hover:text-primary">{project.name}</CardTitle>
                </div>
                {project.state ? (
                  <Badge variant="outline" className="shrink-0 capitalize">
                    {project.state}
                  </Badge>
                ) : null}
              </div>
              <CardDescription className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className="tabular-nums">
                  {project.completedCount}/{project.issueCount} done
                </span>
                <span>·</span>
                <span className="tabular-nums">{project.openCount ?? remaining} open</span>
                {(project.blockedCount ?? 0) > 0 ? (
                  <>
                    <span>·</span>
                    <span className="tabular-nums">{project.blockedCount} blocked</span>
                  </>
                ) : null}
                {project.lastActivityAt ? (
                  <>
                    <span>·</span>
                    <span className="tabular-nums">active {formatWhen(project.lastActivityAt)}</span>
                  </>
                ) : null}
              </CardDescription>
              {(project.topAgents ?? []).length > 0 || project.needsAttention ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(project.topAgents ?? []).map((entry) =>
                    entry.agentKey ? (
                      <span
                        key={entry.agentKey}
                        className="inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground"
                      >
                        <AgentMark agentKey={entry.agentKey} className="size-3.5 text-[7px]" />
                        {agentLabel(entry.agentKey)}
                        <span className="tabular-nums">{entry.open}</span>
                      </span>
                    ) : null,
                  )}
                  {project.needsAttention ? (
                    <Badge variant="destructive" className="gap-1">
                      <TriangleAlert className="size-3" />
                      {(project.attentionReasons ?? []).join(" · ") || "Needs attention"}
                    </Badge>
                  ) : null}
                </div>
              ) : null}
              {categoriesForProject(categories, project.id).length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5" aria-label="Categories">
                  {categoriesForProject(categories, project.id).map((category) => (
                    <span
                      key={category.id}
                      title={`Filed in ${category.name} — organise in Categories`}
                      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium"
                      style={{ borderColor: category.colour, background: `color-mix(in oklch, ${category.colour} 14%, transparent)` }}
                    >
                      <span aria-hidden>{category.icon ?? "📁"}</span>
                      {category.name}
                    </span>
                  ))}
                </div>
              ) : null}
            </CardHeader>
            <CardContent className="mt-auto flex flex-col gap-2.5">
              <div className="flex items-center gap-3">
                <Progress value={linear} className="flex-1" aria-label={`${linear}% complete`} />
                <span className="text-xs font-medium text-foreground tabular-nums">{linear}%</span>
              </div>
              {project.targetDate ? (
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Calendar className="size-3" />
                  <span>Target {formatWhen(project.targetDate)}</span>
                </div>
              ) : null}
            </CardContent>
        </Card>
        <Button
          size="icon"
          variant="ghost"
          className="absolute top-2 right-10 z-20 size-8"
          aria-label={pinned ? `Unpin ${project.name ?? "project"} from favourites` : `Pin ${project.name ?? "project"} to favourites`}
          aria-pressed={pinned}
          onClick={() => toggleFavourite(project.id)}
        >
          <Star className={cn("size-4", pinned ? "fill-current text-primary" : "text-muted-foreground")} />
        </Button>
      </div>
    );
  };

  return (
    <Page
      title="Projects"
      description="Track delivery, spot blockers and pin favourite projects."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" asChild>
            <Link to="/categories">
              <Layers className="size-4" /> Organise categories
            </Link>
          </Button>
          <QuickAddTicket />
        </div>
      }
    >
      {projects.length > 0 ? (
        <div className="bits-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard
            compact
            label="Projects"
            value={projects.length}
            hint={`${totalOpen} open issues`}
            icon={<FolderKanban className="size-4" />}
            tone="info"
          />
          <KpiCard compact label="Total issues" value={totalIssues} icon={<Layers className="size-4" />} />
          <KpiCard
            compact
            label="In flight"
            value={totalStarted}
            hint={attentionCount > 0 ? `${attentionCount} need attention` : undefined}
            icon={<PlayCircle className="size-4" />}
            tone="warning"
          />
          <KpiCard
            compact
            label="Overall done"
            value={`${overallPct}%`}
            hint={`${totalDone} of ${totalIssues} completed`}
            icon={<CheckCircle2 className="size-4" />}
            tone="success"
          />
        </div>
      ) : null}

      {projects.length > 0 ? (
        <ToolbarCard>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1 sm:max-w-72">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-8"
                aria-label="Filter projects"
                placeholder="Filter projects…"
                value={search}
                onChange={(event) => setParam("q", event.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant={stateFilter === "all" ? "default" : "outline"} onClick={() => setParam("state", "all")}>
                All ({projects.length})
              </Button>
              {states.map((state) => (
                <Button
                  key={state}
                  size="sm"
                  variant={stateFilter === state ? "default" : "outline"}
                  onClick={() => setParam("state", state)}
                  className="capitalize"
                >
                  {state}
                </Button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              Agent
              <select aria-label="Filter by agent" value={agentFilter} onChange={(event) => setParam("agent", event.target.value)}>
                <option value="all">All agents</option>
                {agents.map((agent) => (
                  <option key={agent} value={agent}>
                    {agentLabel(agent)}
                  </option>
                ))}
              </select>
            </label>
            {categories.length > 0 ? (
              <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                Folder
                <select aria-label="Filter by folder" value={categoryFilter} onChange={(event) => setParam("category", event.target.value)}>
                  <option value="">All folders</option>
                  {categoryFilter && !activeCategory ? <option value={categoryFilter}>Unavailable folder</option> : null}
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <select
              aria-label="Sort projects"
              className="sm:ml-auto"
              value={sortBy}
              onChange={(event) => setParam("sort", event.target.value)}
            >
              {SORTS.map((sort) => (
                <option key={sort.value} value={sort.value}>
                  {sort.label}
                </option>
              ))}
            </select>
          </div>
          <nav aria-label="Project filters" className="flex flex-wrap gap-2">
            {CHIPS.map((chip) => (
              <FilterChip key={chip.value} to={chipHref(chip.value)} active={chips.has(chip.value)}>
                {chip.label}
                {chip.value === "favourites" && favourites.length > 0 ? ` (${favourites.length})` : ""}
                {chip.value === "attention" && attentionCount > 0 ? ` (${attentionCount})` : ""}
              </FilterChip>
            ))}
            {categories.length > 0 ? (
              <Button
                size="sm"
                variant={groupByCategory ? "default" : "outline"}
                aria-pressed={groupByCategory}
                onClick={() => setParam("group", groupByCategory ? "" : "categories")}
              >
                <Layers className="size-3.5" /> Group by category
              </Button>
            ) : null}
            {activeCategory ? (
              <Button size="sm" variant="ghost" asChild>
                <Link to={`/categories?category=${encodeURIComponent(activeCategory.id)}`}>Open folder</Link>
              </Button>
            ) : null}
            {hasFilters ? (
              <Button size="sm" variant="ghost" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null}
            <span className="ml-auto self-center text-xs text-muted-foreground tabular-nums">
              {filtered.length} of {projects.length} shown
            </span>
          </nav>
        </ToolbarCard>
      ) : null}

      {projects.length === 0 ? (
        <EmptyState title="No projects" description="Projects appear after the first Linear sync." />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No matching projects"
          description="Try a different search or clear the filters."
          action={
            <Button variant="outline" onClick={clearFilters}>
              Reset search and filters
            </Button>
          }
        />
      ) : groupByCategory ? (
        <>
          {categorySections.map((section) => (
            <CollapsibleSection
              key={section.category?.id ?? "uncategorised"}
              aria-label={section.category ? `${section.category.name} projects` : "Uncategorised projects"}
              collapseKey={`projects:category:${section.category?.id ?? "uncategorised"}`}
              className="gap-3"
              contentClassName="gap-0"
              header={
                <h2 className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-base font-semibold tracking-tight">
                  <span aria-hidden>{section.category?.icon ?? "🗂️"}</span>
                  {section.category?.name ?? "Uncategorised"}
                  <Badge variant="secondary" className="tabular-nums">
                    {section.projects.length}
                  </Badge>
                  {section.category ? (
                    <Link
                      to={`/categories?category=${encodeURIComponent(section.category.id)}`}
                      className="text-xs font-medium text-primary underline-offset-2 hover:underline"
                    >
                      Open folder
                    </Link>
                  ) : (
                    <Link to="/categories" className="text-xs font-medium text-primary underline-offset-2 hover:underline">
                      File these in Categories
                    </Link>
                  )}
                </h2>
              }
            >
              <div className="bits-stagger grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{section.projects.map(card)}</div>
            </CollapsibleSection>
          ))}
        </>
      ) : (
        <>
          {favouriteProjects.length > 0 ? (
            <CollapsibleSection
              aria-label="Favourites"
              collapseKey="projects:favourites"
              className="gap-3"
              contentClassName="gap-0"
              header={
                <h2 className="flex min-w-0 flex-1 items-center gap-2 text-base font-semibold tracking-tight">
                  <Star className="size-4 fill-current text-primary" />
                  Favourites
                </h2>
              }
            >
              <div className="bits-stagger grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{favouriteProjects.map(card)}</div>
            </CollapsibleSection>
          ) : null}
          {restProjects.length > 0 ? (
            <CollapsibleSection
              aria-label={favouriteProjects.length > 0 ? "All other projects" : "Projects"}
              collapseKey="projects:all"
              className="gap-3"
              contentClassName="gap-0"
              header={
                favouriteProjects.length > 0 ? (
                  <h2 className="min-w-0 flex-1 text-base font-semibold tracking-tight">All other projects</h2>
                ) : undefined
              }
            >
              <div className="bits-stagger grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{restProjects.map(card)}</div>
            </CollapsibleSection>
          ) : null}
        </>
      )}
    </Page>
  );
}
