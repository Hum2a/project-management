import { Archive, Check, FolderOpen, Layers, Plus, RotateCcw, Search, ShieldCheck, Sparkles } from "@/components/animate-ui";
import { AGENT_IDENTITIES, AGENT_PRODUCTS } from "@pm/core";
import { ArrowDown, ArrowUp, ExternalLink, FolderPlus, GripVertical, Pencil, Trash2, X } from "lucide-react";
import { useMemo, useState, type DragEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { Folder } from "@/components/folder";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { KpiCard, ToolbarCard } from "@/components/ui-kit";
import { ApiError, agentOrAdminHeaders, api, useApi } from "@/lib/api";
import { agentLabel, agentProductLabel } from "@/lib/agents";
import {
  CATEGORY_COLOURS,
  CATEGORY_ICONS,
  PERMISSION_LEVELS,
  blankDraft,
  categoriesForProject,
  categoryTree,
  descendantIds,
  draftFromCategory,
  draftPayload,
  filterCategories,
  flattenTree,
  movedSiblingIds,
  normalizeCategoriesResponse,
  parseList,
  rulesAreEmpty,
  rulesMatchProject,
  slugify,
  toggleId,
  uncategorisedIds,
  type Category,
  type CategoryDraft,
  type CategoryFilter,
  type CategoryNode,
  type PermissionLevel,
} from "@/lib/categories";
import { formatWhen } from "@/lib/format";
import { useRefresh } from "@/lib/refresh";
import type { ProjectRow } from "@/lib/types";
import { cn } from "@/lib/utils";

const DRAG_TYPE = "application/x-pm-project";
type AssignMode = "add" | "remove" | "replace";
type EditorTab = "details" | "rules" | "permissions" | "audit";

const STARTERS = [
  { name: "Games", icon: "🎮", colour: "#a855f7" },
  { name: "Apps", icon: "📱", colour: "#3b82f6" },
  { name: "Infrastructure", icon: "🛠️", colour: "#14b8a6" },
  { name: "Experiments", icon: "🧪", colour: "#ec4899" },
  { name: "Marketing", icon: "📊", colour: "#f59e0b" },
];

export function CategoriesPage() {
  // archived=all: the list endpoint hides archived folders by default.
  const categoriesQuery = useApi<unknown>("/api/categories?archived=all");
  const auditQuery = useApi<unknown>("/api/categories/audit?limit=50");
  const projectsQuery = useApi<{ projects: ProjectRow[] }>("/api/projects");
  const { refresh } = useRefresh();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<CategoryFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(params.get("category"));
  const [openId, setOpenId] = useState<string | null>(params.get("category"));
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [checkedCategories, setCheckedCategories] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ draft: CategoryDraft; editing: Category | null; tab: EditorTab } | null>(null);

  const response = useMemo(() => {
    const base = normalizeCategoriesResponse(categoriesQuery.data ?? { categories: [] });
    const audit = normalizeCategoriesResponse({ categories: [], audit: (auditQuery.data as { audit?: unknown })?.audit }).audit;
    return { ...base, audit: audit.length ? audit : base.audit };
  }, [categoriesQuery.data, auditQuery.data]);
  const categories = response.categories;
  const projects = useMemo(() => projectsQuery.data?.projects ?? [], [projectsQuery.data]);
  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const categoryById = useMemo(() => new Map(categories.map((category) => [category.id, category])), [categories]);
  const projectName = (id: string) => projectById.get(id)?.name ?? id;
  const uncategorised = useMemo(
    () => uncategorisedIds(response, projects.map((project) => project.id)),
    [response, projects],
  );
  const visible = useMemo(
    () => filterCategories(categories, search, filter, projectName),
    // projectName is derived from projectById; listed via projects below.
    // Deliberately partial deps (see Biome useExhaustiveDependencies warning): re-running on every identity change would loop/refetch.
    [categories, search, filter, projects],
  );
  const tree = useMemo(() => categoryTree(visible), [visible]);
  const depthById = useMemo(
    () => new Map(flattenTree(categoryTree(categories)).map((node) => [node.category.id, node.depth])),
    [categories],
  );
  const selected = selectedId ? categoryById.get(selectedId) ?? null : null;
  const picked = pickedId ? projectById.get(pickedId) ?? null : null;
  const activeCategories = categories.filter((category) => !category.archived);
  const filedCount = projects.length - uncategorised.length;

  const agentKeys = useMemo(() => {
    const keys = new Set(AGENT_IDENTITIES.map((identity) => identity.key));
    for (const project of projects) for (const entry of project.topAgents ?? []) if (entry.agentKey) keys.add(entry.agentKey);
    for (const category of categories) {
      category.rules.agents.forEach((key) => keys.add(key));
      Object.keys(category.permissions.agents).forEach((key) => keys.add(key));
    }
    return [...keys].sort((a, b) => agentLabel(a).localeCompare(agentLabel(b)));
  }, [projects, categories]);
  const products = useMemo(() => {
    const names = new Set<string>(AGENT_PRODUCTS);
    for (const category of categories) {
      category.rules.products.forEach((name) => names.add(name));
      Object.keys(category.permissions.products).forEach((name) => names.add(name));
    }
    return [...names].sort();
  }, [categories]);

  async function write(label: string, run: () => Promise<unknown>, success: string): Promise<boolean> {
    setBusy(label);
    try {
      await run();
      toast.success(success);
      refresh();
      return true;
    } catch (error) {
      toast.error(
        error instanceof ApiError && error.status === 401
          ? "Sign in to organise categories: set an admin token or an agent token first."
          : error instanceof Error ? error.message : "Request failed",
      );
      return false;
    } finally {
      setBusy(null);
    }
  }

  const post = (path: string, body: unknown, method = "POST") =>
    api(path, { method, headers: agentOrAdminHeaders(), body: JSON.stringify(body) });

  async function assign(projectIds: string[], category: Category, mode: AssignMode) {
    if (projectIds.length === 0) return;
    const verb = mode === "remove" ? "Removed from" : mode === "replace" ? "Set contents of" : "Filed in";
    const ok = await write(
      `assign-${category.id}`,
      () => post(`/api/categories/${encodeURIComponent(category.id)}/projects`, { projectIds, mode }),
      `${verb} ${category.name}: ${projectIds.map(projectName).join(", ")}`,
    );
    if (ok) setPickedId(null);
  }

  async function unfile(projectId: string) {
    const containing = categoriesForProject(activeCategories, projectId);
    if (containing.length === 0) return;
    await write(
      `unfile-${projectId}`,
      async () => {
        for (const category of containing) {
          await post(`/api/categories/${encodeURIComponent(category.id)}/projects`, { projectIds: [projectId], mode: "remove" });
        }
      },
      `${projectName(projectId)} moved to Uncategorised`,
    );
    setPickedId(null);
  }

  function select(category: Category | null) {
    setSelectedId(category?.id ?? null);
    setOpenId(category?.id ?? null);
    const next = new URLSearchParams(params);
    if (category) next.set("category", category.id);
    else next.delete("category");
    setParams(next, { replace: true });
  }

  function openEditor(editing: Category | null, tab: EditorTab = "details", parentId = "") {
    setEditor({
      editing,
      tab,
      draft: editing ? draftFromCategory(editing) : blankDraft(categories.length, parentId),
    });
  }

  async function saveEditor() {
    if (!editor || !editor.draft.name.trim()) return;
    const payload = draftPayload(editor.draft);
    const ok = await write(
      "save-category",
      () => editor.editing
        ? post(`/api/categories/${encodeURIComponent(editor.editing.id)}`, payload, "PATCH")
        : post("/api/categories", payload),
      editor.editing ? `Saved ${editor.draft.name.trim()}` : `Created folder ${editor.draft.name.trim()}`,
    );
    if (ok) setEditor(null);
  }

  async function deleteCategory(category: Category) {
    if (!window.confirm(`Permanently delete the “${category.name}” folder? Projects inside it are not deleted, and sub-folders move to top level. Archive instead if you might want it back.`)) return;
    const ok = await write(
      `delete-${category.id}`,
      () => api(`/api/categories/${encodeURIComponent(category.id)}?hard=1`, { method: "DELETE", headers: agentOrAdminHeaders() }),
      `Deleted ${category.name}`,
    );
    if (ok && selectedId === category.id) select(null);
  }

  async function archiveToggle(category: Category) {
    await write(
      `archive-${category.id}`,
      () => post(`/api/categories/${encodeURIComponent(category.id)}`, { archived: !category.archived }, "PATCH"),
      category.archived ? `Restored ${category.name}` : `Archived ${category.name}`,
    );
  }

  const [bulkColour, setBulkColour] = useState("#6366f1");
  const [bulkParent, setBulkParent] = useState("");
  async function bulk(action: "archive" | "restore" | "set-colour" | "set-parent") {
    const ids = [...checkedCategories];
    if (ids.length === 0) return;
    const body =
      action === "set-colour" ? { ids, action, colour: bulkColour }
      : action === "set-parent" ? { ids, action, parentId: bulkParent || null }
      : { ids, action };
    const ok = await write(
      "bulk",
      () => post("/api/categories/bulk", body),
      `${action === "archive" ? "Archived" : action === "restore" ? "Restored" : action === "set-colour" ? "Recoloured" : "Reparented"} ${ids.length} folders`,
    );
    if (ok) setCheckedCategories(new Set());
  }

  async function reorder(category: Category, direction: -1 | 1) {
    const ids = movedSiblingIds(categories, category.id, direction);
    if (!ids) return;
    await write("reorder", () => post("/api/categories/reorder", { ids }), `Moved ${category.name} ${direction < 0 ? "up" : "down"}`);
  }

  async function createStarters() {
    await write(
      "starters",
      async () => {
        for (const [index, starter] of STARTERS.entries()) {
          await post("/api/categories", { ...starter, slug: slugify(starter.name), sortOrder: index });
        }
      },
      "Starter folders created — drag projects in",
    );
  }

  // HTML5 drag-and-drop; click-pick + assign buttons/selects cover touch & keyboard.
  function dragProps(projectId: string) {
    return {
      draggable: true,
      onDragStart: (event: DragEvent) => {
        setDragId(projectId);
        event.dataTransfer.setData(DRAG_TYPE, projectId);
        event.dataTransfer.setData("text/plain", projectId);
        event.dataTransfer.effectAllowed = "move";
      },
      onDragEnd: () => { setDragId(null); setDropId(null); },
    };
  }
  function dropProps(targetId: string, onDropProject: (projectId: string) => void) {
    return {
      onDragOver: (event: DragEvent) => {
        if (!dragId && !event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropId(targetId);
      },
      onDragLeave: () => setDropId((current) => (current === targetId ? null : current)),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        const projectId = event.dataTransfer.getData(DRAG_TYPE) || event.dataTransfer.getData("text/plain") || dragId;
        setDropId(null);
        setDragId(null);
        if (projectId && projectById.has(projectId)) onDropProject(projectId);
      },
    };
  }

  if ((categoriesQuery.loading || projectsQuery.loading) && !categoriesQuery.data && !projectsQuery.data) {
    return <PageSkeleton />;
  }
  if (projectsQuery.error && !projectsQuery.data) {
    return <Page title="Categories"><ErrorState message={projectsQuery.error} /></Page>;
  }

  const chip = (project: ProjectRow, assignable = true) => (
    <span
      key={project.id}
      {...dragProps(project.id)}
      className={cn(
        "group inline-flex max-w-full cursor-grab items-center gap-1 rounded-full border bg-background py-1 pr-1.5 pl-1 text-xs shadow-xs active:cursor-grabbing",
        pickedId === project.id && "border-primary ring-2 ring-primary/40",
        dragId === project.id && "opacity-50",
      )}
    >
      <GripVertical className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <button
        type="button"
        aria-pressed={pickedId === project.id}
        title={pickedId === project.id ? "Picked — now choose a folder" : "Pick up, then choose a folder (or drag)"}
        className="min-w-0 truncate font-medium hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setPickedId(pickedId === project.id ? null : project.id)}
      >
        {project.name ?? project.id}
      </button>
      <Link
        to={`/projects/${project.id}`}
        aria-label={`Open ${project.name ?? "project"}`}
        className="shrink-0 rounded-full p-0.5 text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ExternalLink className="size-3" aria-hidden />
      </Link>
      {assignable && activeCategories.length > 0 ? (
        <select
          aria-label={`File ${project.name ?? "project"} in a folder`}
          className="h-6 max-w-28 shrink-0 border-0 bg-muted/60 px-1 text-[11px]"
          value=""
          disabled={busy !== null}
          onChange={(event) => {
            const category = categoryById.get(event.target.value);
            if (category) void assign([project.id], category, "add");
          }}
        >
          <option value="">File in…</option>
          {activeCategories.map((category) => (
            <option key={category.id} value={category.id} disabled={category.projectIds.includes(project.id)}>
              {category.icon ? `${category.icon} ` : ""}{category.name}
            </option>
          ))}
        </select>
      ) : null}
    </span>
  );

  const renderNode = (node: CategoryNode): React.ReactNode => {
    const category = node.category;
    const parent = category.parentId ? categoryById.get(category.parentId) : undefined;
    const isDrop = dropId === category.id;
    const canAssignPicked = picked && !category.archived && !category.projectIds.includes(picked.id);
    return (
      <div key={category.id} className="min-w-0">
        <article
          aria-label={`${category.name} folder`}
          {...dropProps(category.id, (projectId) => { if (!category.archived) void assign([projectId], category, "add"); })}
          className={cn(
            "flex h-full flex-col gap-2 rounded-2xl border bg-card p-3 shadow-xs transition-shadow",
            selectedId === category.id && "border-primary/60 ring-2 ring-primary/30",
            isDrop && "border-primary ring-2 ring-primary/50",
            category.archived && "bg-muted/40",
          )}
          style={node.depth > 0 ? { marginLeft: `${Math.min(node.depth, 3) * 1.1}rem` } : undefined}
        >
          <div className="flex items-start gap-2">
            <input
              type="checkbox"
              aria-label={`Select ${category.name} for bulk actions`}
              checked={checkedCategories.has(category.id)}
              onChange={() => setCheckedCategories(toggleId(checkedCategories, category.id))}
              className="mt-1 size-4 shrink-0 accent-primary"
            />
            <button
              type="button"
              aria-expanded={openId === category.id}
              aria-label={`${openId === category.id ? "Close" : "Open"} ${category.name} folder and show its contents`}
              className="min-w-0 flex-1 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => (selectedId === category.id ? select(null) : select(category))}
            >
              <Folder
                colour={category.colour}
                label={`${category.name} folder with ${category.projectCount} projects`}
                open={openId === category.id}
                dropActive={isDrop}
                muted={category.archived}
                papers={category.projectIds.map((id) => ({ id, label: projectName(id) }))}
              />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span aria-hidden className="text-base leading-none">{category.icon ?? "📁"}</span>
            <h3 className="min-w-0 truncate font-semibold tracking-tight">{category.name}</h3>
            <Badge variant="secondary" className="tabular-nums">
              {category.projectCount} {category.projectCount === 1 ? "project" : "projects"}
            </Badge>
            {category.archived ? <Badge variant="outline">Archived</Badge> : null}
            {node.depth > 0 ? <Badge variant="outline">Nested{parent ? ` in ${parent.name}` : ""}</Badge> : null}
            {!rulesAreEmpty(category.rules) ? (
              <Badge variant="outline" title="Auto-assign rules are set">
                <Sparkles className="size-3" /> Auto-file{category.rules.requireApproval ? " · approval" : ""}
              </Badge>
            ) : null}
            <Badge variant="outline" title="Default permission level">
              <ShieldCheck className="size-3" /> {category.permissions.defaultLevel}
            </Badge>
          </div>
          {category.description ? <p className="text-sm text-muted-foreground">{category.description}</p> : null}

          {category.projectIds.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {category.projectIds.slice(0, 4).map((id) => {
                const project = projectById.get(id);
                return project ? chip(project) : null;
              })}
              {category.projectIds.length > 4 ? (
                <button type="button" className="text-xs font-medium text-primary underline-offset-2 hover:underline" onClick={() => select(category)}>
                  +{category.projectIds.length - 4} more in contents
                </button>
              ) : null}
            </div>
          ) : null}

          {canAssignPicked ? (
            <Button size="sm" disabled={busy !== null} onClick={() => void assign([picked.id], category, "add")}>
              <Check className="size-3.5" /> File “{picked.name ?? picked.id}” here
            </Button>
          ) : null}

          <div className="mt-auto flex flex-wrap items-center gap-1 pt-1">
            <Button size="sm" variant={selectedId === category.id ? "default" : "outline"} onClick={() => select(category)}>
              <FolderOpen className="size-3.5" /> Contents
            </Button>
            <Button size="sm" variant="ghost" onClick={() => openEditor(category)}>
              <Pencil className="size-3.5" /> Edit
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label={`Add a sub-folder inside ${category.name}`} title="Add sub-folder" onClick={() => openEditor(null, "details", category.id)}>
              <FolderPlus className="size-4" />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label={`Move ${category.name} earlier`} title="Move earlier" disabled={busy !== null} onClick={() => void reorder(category, -1)}>
              <ArrowUp className="size-4" />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label={`Move ${category.name} later`} title="Move later" disabled={busy !== null} onClick={() => void reorder(category, 1)}>
              <ArrowDown className="size-4" />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label={`${category.archived ? "Restore" : "Archive"} ${category.name}`} title={category.archived ? "Restore" : "Archive"} disabled={busy !== null} onClick={() => void archiveToggle(category)}>
              {category.archived ? <RotateCcw className="size-4" /> : <Archive className="size-4" />}
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label={`Delete ${category.name}`} title="Permanently delete folder" disabled={busy !== null} onClick={() => void deleteCategory(category)}>
              <Trash2 className="size-4 text-destructive" />
            </Button>
            <Link to={`/projects?category=${encodeURIComponent(category.id)}`} className="ml-auto text-xs font-medium text-primary underline-offset-2 hover:underline">
              View projects
            </Link>
          </div>
        </article>
        {node.children.length > 0 ? (
          <div className="mt-3 flex flex-col gap-3 border-l-2 border-dashed pl-2" style={{ borderColor: category.colour }}>
            {node.children.map(renderNode)}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <Page
      title="Categories"
      description="Organise projects into folders. Drag a project onto a folder, pick it up and tap a folder, or use its “File in…” menu."
      breadcrumbs={[{ label: "Projects", to: "/projects" }]}
      currentCrumb="Categories"
      actions={
        <Button onClick={() => openEditor(null)}>
          <Plus className="size-4" /> New folder
        </Button>
      }
    >
      {categoriesQuery.error ? (
        <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm">
          Could not load categories ({categoriesQuery.error}). Your projects are below; folder actions will
          start working once the categories API responds.
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard compact label="Folders" value={activeCategories.length} hint={`${categories.length - activeCategories.length} archived`} icon={<Layers className="size-4" />} tone="info" />
        <KpiCard compact label="Filed projects" value={`${filedCount}/${projects.length}`} hint={projects.length ? `${Math.round((filedCount / projects.length) * 100)}% organised` : undefined} icon={<FolderOpen className="size-4" />} tone="success" />
        <KpiCard compact label="Uncategorised" value={uncategorised.length} hint={uncategorised.length ? "Drag them into a folder" : "Everything is filed"} icon={<Sparkles className="size-4" />} tone={uncategorised.length ? "warning" : "success"} />
        <KpiCard compact label="Auto-file rules" value={categories.filter((c) => !rulesAreEmpty(c.rules)).length} hint="Folders with rules" icon={<ShieldCheck className="size-4" />} />
      </div>

      <ToolbarCard>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1 sm:max-w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" aria-label="Search folders and filed projects" placeholder="Search folders or projects…" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <select aria-label="Filter folders" value={filter} onChange={(event) => setFilter(event.target.value as CategoryFilter)}>
            <option value="all">All folders</option>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
            <option value="filled">With projects</option>
            <option value="empty">Empty</option>
          </select>
          <span className="text-xs text-muted-foreground tabular-nums">{visible.length} of {categories.length} shown</span>
          {checkedCategories.size > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto" role="group" aria-label="Bulk folder actions">
              <span className="text-xs font-medium">{checkedCategories.size} selected</span>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void bulk("archive")}>Archive</Button>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void bulk("restore")}>Restore</Button>
              <input type="color" aria-label="Bulk folder colour" className="h-7 w-10 cursor-pointer rounded border bg-background p-0.5" value={bulkColour} onChange={(event) => setBulkColour(event.target.value)} />
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void bulk("set-colour")}>Set colour</Button>
              <select aria-label="Bulk parent folder" value={bulkParent} onChange={(event) => setBulkParent(event.target.value)}>
                <option value="">Top level</option>
                {categories.filter((category) => !checkedCategories.has(category.id)).map((category) => (
                  <option key={category.id} value={category.id}>{category.name}</option>
                ))}
              </select>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void bulk("set-parent")}>Set parent</Button>
              <Button size="sm" variant="ghost" onClick={() => setCheckedCategories(new Set())}>Clear</Button>
            </div>
          ) : null}
        </div>
      </ToolbarCard>

      {picked ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/50 bg-primary/10 px-4 py-2.5 text-sm" role="status">
          <span>Picked up <strong>{picked.name ?? picked.id}</strong> — file it in:</span>
          <select
            aria-label={`File ${picked.name ?? "project"} in a folder`}
            value=""
            disabled={busy !== null}
            onChange={(event) => {
              const category = categoryById.get(event.target.value);
              if (category) void assign([picked.id], category, "add");
            }}
          >
            <option value="">Choose a folder…</option>
            {activeCategories.map((category) => (
              <option key={category.id} value={category.id} disabled={category.projectIds.includes(picked.id)}>
                {"  ".repeat(depthById.get(category.id) ?? 0)}{category.icon ? `${category.icon} ` : ""}{category.name}
              </option>
            ))}
          </select>
          <span className="text-muted-foreground">or tap “File here” on a folder.</span>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setPickedId(null)}>
            <X className="size-3.5" /> Put down
          </Button>
        </div>
      ) : null}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <section
            aria-label="Uncategorised projects"
            {...dropProps("__uncategorised", (projectId) => void unfile(projectId))}
            className={cn(
              "rounded-2xl border border-dashed bg-muted/30 p-4",
              dropId === "__uncategorised" && "border-primary bg-primary/10 ring-2 ring-primary/40",
            )}
          >
            <div className="flex flex-wrap items-baseline gap-2">
              <h2 className="font-semibold tracking-tight">Uncategorised tray</h2>
              <Badge variant="secondary" className="tabular-nums">{uncategorised.length}</Badge>
              <p className="text-xs text-muted-foreground">
                Drag projects from here onto a folder. Drag a filed project back here to unfile it.
              </p>
            </div>
            {uncategorised.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {uncategorised.map((id) => {
                  const project = projectById.get(id);
                  return project ? chip(project) : null;
                })}
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">🎉 Every project is filed in a folder.</p>
            )}
          </section>

          {categories.length === 0 && !categoriesQuery.error ? (
            <EmptyState
              title="No folders yet"
              description="Create your first category folder, or start with a starter set and drag projects in."
              action={
                <>
                  <Button onClick={() => openEditor(null)}><Plus className="size-4" /> New folder</Button>
                  <Button variant="outline" disabled={busy !== null} onClick={() => void createStarters()}>
                    <Sparkles className="size-4" /> Add starter folders
                  </Button>
                </>
              }
            />
          ) : visible.length === 0 ? (
            <EmptyState title="No matching folders" description="Try clearing the search or choosing a different filter." />
          ) : (
            <section aria-label="Category folders" className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {tree.map(renderNode)}
            </section>
          )}
        </div>

        <aside className="min-w-0 xl:sticky xl:top-20">
          {selected ? (
            <ContentsPanel
              key={selected.id}
              category={selected}
              categories={categories}
              projects={projects}
              audit={[...selected.audit, ...response.audit.filter((entry) => entry.categoryId === selected.id)]}
              busy={busy !== null}
              chip={chip}
              onAssign={(ids, mode) => void assign(ids, selected, mode)}
              onEdit={(tab) => openEditor(selected, tab)}
              onClose={() => select(null)}
            />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><FolderOpen className="size-4" /> Folder contents</CardTitle>
                <CardDescription>
                  Open a folder to bulk-add or remove projects, tune its auto-file rules and permissions, and see its audit trail.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 text-sm text-muted-foreground">
                <p>Tip: folders can nest — use the sub-folder button on any folder. Rules can auto-file new projects by name, agent or product, and permissions control who can view, edit or manage each folder.</p>
                {response.audit.length > 0 ? (
                  <div>
                    <h3 className="mb-1.5 font-medium text-foreground">Recent activity</h3>
                    <AuditList entries={response.audit.slice(0, 8)} categoryName={(id) => (id ? categoryById.get(id)?.name : undefined)} />
                  </div>
                ) : null}
              </CardContent>
            </Card>
          )}
        </aside>
      </div>

      {editor ? (
        <EditorDialog
          key={`${editor.editing?.id ?? "new"}-${editor.draft.parentId}`}
          editor={editor}
          categories={categories}
          agentKeys={agentKeys}
          products={products}
          projects={projects}
          busy={busy !== null}
          onChange={(draft) => setEditor({ ...editor, draft })}
          onTab={(tab) => setEditor({ ...editor, tab })}
          onClose={() => setEditor(null)}
          onSave={() => void saveEditor()}
        />
      ) : null}
    </Page>
  );
}

function AuditList({
  entries,
  categoryName,
}: {
  entries: { id: string; at: string | null; actor: string | null; action: string; detail: string | null; categoryId: string | null }[];
  categoryName?: (id: string | null) => string | undefined;
}) {
  const seen = new Set<string>();
  const unique = entries.filter((entry) => (seen.has(entry.id) ? false : (seen.add(entry.id), true)));
  if (unique.length === 0) return <p className="text-sm text-muted-foreground">No audit entries yet.</p>;
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {unique.map((entry) => (
        <li key={entry.id} className="rounded-lg border bg-muted/30 px-3 py-2">
          <span className="font-medium capitalize">{entry.action.replace(/[-_]/g, " ")}</span>
          {categoryName?.(entry.categoryId) ? <span className="text-muted-foreground"> · {categoryName(entry.categoryId)}</span> : null}
          {entry.detail ? <span className="block text-muted-foreground">{entry.detail}</span> : null}
          <span className="block text-xs text-muted-foreground">
            {entry.actor ? `${agentLabel(entry.actor)} · ` : ""}{entry.at ? formatWhen(entry.at) : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

function ContentsPanel({
  category,
  categories,
  projects,
  audit,
  busy,
  chip,
  onAssign,
  onEdit,
  onClose,
}: {
  category: Category;
  categories: Category[];
  projects: ProjectRow[];
  audit: Category["audit"];
  busy: boolean;
  chip: (project: ProjectRow, assignable?: boolean) => React.ReactNode;
  onAssign: (projectIds: string[], mode: AssignMode) => void;
  onEdit: (tab: EditorTab) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set(category.projectIds));
  const inside = new Set(category.projectIds);
  const needle = query.trim().toLowerCase();
  const listed = projects
    .filter((project) => !needle || (project.name ?? "").toLowerCase().includes(needle))
    .sort((a, b) => Number(inside.has(b.id)) - Number(inside.has(a.id)) || (a.name ?? "").localeCompare(b.name ?? ""));
  const toAdd = [...checked].filter((id) => !inside.has(id));
  const toRemove = [...checked].filter((id) => inside.has(id));
  const parent = category.parentId ? categories.find((entry) => entry.id === category.parentId) : undefined;

  return (
    <Card>
      <CardHeader className="gap-1.5">
        <div className="flex items-start gap-2">
          <span aria-hidden className="text-xl leading-none">{category.icon ?? "📁"}</span>
          <div className="min-w-0 flex-1">
            <CardTitle className="truncate">{category.name}</CardTitle>
            <CardDescription>
              {category.projectCount} projects{parent ? ` · inside ${parent.name}` : ""}{category.archived ? " · archived" : ""}
              {category.description ? ` — ${category.description}` : ""}
            </CardDescription>
          </div>
          <span aria-hidden className="mt-1 size-4 shrink-0 rounded-full border" style={{ background: category.colour }} />
          <Button size="icon-sm" variant="ghost" aria-label="Close contents panel" onClick={onClose}><X className="size-4" /></Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" onClick={() => onEdit("details")}><Pencil className="size-3.5" /> Edit</Button>
          <Button size="sm" variant="outline" onClick={() => onEdit("rules")}><Sparkles className="size-3.5" /> Rules</Button>
          <Button size="sm" variant="outline" onClick={() => onEdit("permissions")}><ShieldCheck className="size-3.5" /> Permissions</Button>
          <Button size="sm" variant="ghost" asChild>
            <Link to={`/projects?category=${encodeURIComponent(category.id)}`}>View projects</Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div>
          <h3 className="mb-2 text-sm font-medium">Filed here</h3>
          {category.projectIds.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {category.projectIds.map((id) => {
                const project = projects.find((entry) => entry.id === id);
                return project ? (
                  <span key={id} className="inline-flex items-center gap-1">
                    {chip(project)}
                    <button
                      type="button"
                      aria-label={`Remove ${project.name ?? "project"} from ${category.name}`}
                      title="Remove from folder"
                      disabled={busy}
                      className="rounded-full border p-1 text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => onAssign([id], "remove")}
                    >
                      <X className="size-3" aria-hidden />
                    </button>
                  </span>
                ) : null;
              })}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing filed yet — tick projects below or drag them onto the folder.</p>
          )}
        </div>

        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium">Bulk add / remove</h3>
            <span className="text-xs text-muted-foreground tabular-nums">{checked.size} ticked</span>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setChecked(new Set(category.projectIds))}>Reset ticks</Button>
          </div>
          <Input aria-label="Search projects to file" placeholder="Search projects…" value={query} onChange={(event) => setQuery(event.target.value)} />
          <ul className="mt-2 max-h-72 overflow-y-auto rounded-xl border" aria-label={`Projects for ${category.name}`}>
            {listed.map((project) => (
              <li key={project.id} className="border-b last:border-b-0">
                <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted/50">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-primary"
                    checked={checked.has(project.id)}
                    onChange={() => setChecked(toggleId(checked, project.id))}
                  />
                  <span className="min-w-0 flex-1 truncate">{project.name ?? project.id}</span>
                  {inside.has(project.id) ? <Badge variant="secondary">Filed</Badge> : null}
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{project.openCount ?? 0} open</span>
                </label>
              </li>
            ))}
            {listed.length === 0 ? <li className="px-3 py-3 text-sm text-muted-foreground">No projects match.</li> : null}
          </ul>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Button size="sm" disabled={busy || toAdd.length === 0} onClick={() => onAssign(toAdd, "add")}>
              Add {toAdd.length || ""} ticked
            </Button>
            <Button size="sm" variant="outline" disabled={busy || toRemove.length === 0} onClick={() => onAssign(toRemove, "remove")}>
              Remove {toRemove.length || ""} ticked
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} title="Replace the folder contents with exactly the ticked projects" onClick={() => onAssign([...checked], "replace")}>
              Set exact contents
            </Button>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-lg border bg-muted/30 px-3 py-2">
            <dt className="text-xs text-muted-foreground">Auto-file</dt>
            <dd className="font-medium">
              {rulesAreEmpty(category.rules) ? "Off" : [
                category.rules.nameContains.length ? `name: ${category.rules.nameContains.join(", ")}` : "",
                category.rules.agents.length ? `agents: ${category.rules.agents.map(agentLabel).join(", ")}` : "",
                category.rules.products.length ? `products: ${category.rules.products.join(", ")}` : "",
                category.rules.ticketCategories.length ? `tickets: ${category.rules.ticketCategories.join(", ")}` : "",
              ].filter(Boolean).join(" · ")}
            </dd>
          </div>
          <div className="rounded-lg border bg-muted/30 px-3 py-2">
            <dt className="text-xs text-muted-foreground">Permissions</dt>
            <dd className="font-medium">
              Default {category.permissions.defaultLevel}
              {category.permissions.inherit ? " · inherits" : ""}
              {Object.keys(category.permissions.agents).length ? ` · ${Object.keys(category.permissions.agents).length} agent overrides` : ""}
              {Object.keys(category.permissions.products).length ? ` · ${Object.keys(category.permissions.products).length} product overrides` : ""}
            </dd>
          </div>
        </dl>

        {audit.length > 0 ? (
          <div>
            <h3 className="mb-2 text-sm font-medium">Audit</h3>
            <AuditList entries={audit.slice(0, 10)} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function LevelSelect({
  label,
  value,
  onChange,
  allowInherit = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  allowInherit?: boolean;
}) {
  return (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      {allowInherit ? <option value="">Inherit</option> : null}
      {PERMISSION_LEVELS.map((level) => (
        <option key={level} value={level}>{level[0]!.toUpperCase() + level.slice(1)}</option>
      ))}
    </select>
  );
}

function ToggleChips({
  label,
  options,
  selected,
  onToggle,
}: {
  label: string;
  options: { value: string; label: string }[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <div>
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto" role="group" aria-label={label}>
        {options.map((option) => {
          const active = selected.includes(option.value);
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => onToggle(option.value)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function EditorDialog({
  editor,
  categories,
  agentKeys,
  products,
  projects,
  busy,
  onChange,
  onTab,
  onClose,
  onSave,
}: {
  editor: { draft: CategoryDraft; editing: Category | null; tab: EditorTab };
  categories: Category[];
  agentKeys: string[];
  products: string[];
  projects: ProjectRow[];
  busy: boolean;
  onChange: (draft: CategoryDraft) => void;
  onTab: (tab: EditorTab) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const { draft, editing } = editor;
  const [containsText, setContainsText] = useState(draft.rules.nameContains.join(", "));
  const [ticketCategoriesText, setTicketCategoriesText] = useState(draft.rules.ticketCategories.join(", "));
  const set = (patch: Partial<CategoryDraft>) => onChange({ ...draft, ...patch });
  const setRules = (patch: Partial<CategoryDraft["rules"]>) => set({ rules: { ...draft.rules, ...patch } });
  const setPermissions = (patch: Partial<CategoryDraft["permissions"]>) =>
    set({ permissions: { ...draft.permissions, ...patch } });
  const toggleIn = (list: string[], value: string) =>
    list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value];
  const invalidParents = editing ? descendantIds(categories, editing.id) : new Set<string>();
  const parentOptions = categories.filter((category) => !invalidParents.has(category.id));
  const preview = projects.filter((project) =>
    rulesMatchProject(draft.rules, {
      id: project.id,
      name: project.name,
      agentKeys: (project.topAgents ?? []).map((entry) => entry.agentKey).filter((key): key is string => Boolean(key)),
      products: [...new Set((project.topAgents ?? []).map((entry) => agentProductLabel(entry.agentKey)).filter((name): name is string => Boolean(name)))],
    }),
  );
  const levelMapEditor = (
    kind: "agents" | "products",
    rows: { value: string; label: string }[],
  ) => (
    <div className="max-h-44 overflow-y-auto rounded-xl border">
      {rows.map((row) => (
        <div key={row.value} className="flex items-center gap-2 border-b px-3 py-1.5 last:border-b-0">
          <span className="min-w-0 flex-1 truncate text-sm">{row.label}</span>
          <LevelSelect
            allowInherit
            label={`${row.label} permission level`}
            value={draft.permissions[kind][row.value] ?? ""}
            onChange={(value) => {
              const next = { ...draft.permissions[kind] };
              if (value) next[row.value] = value as PermissionLevel;
              else delete next[row.value];
              setPermissions({ [kind]: next });
            }}
          />
        </div>
      ))}
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit “${editing.name}”` : "New category folder"}</DialogTitle>
          <DialogDescription>
            Details, auto-file rules and permissions for this folder. Projects are filed from the folder grid.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-3 rounded-xl border bg-muted/30 px-3 py-2">
          <span aria-hidden className="text-2xl">{draft.icon || "📁"}</span>
          <span aria-hidden className="size-6 rounded-lg border" style={{ background: draft.colour }} />
          <span className="min-w-0">
            <span className="block truncate font-semibold">{draft.name.trim() || "Untitled folder"}</span>
            <span className="block truncate text-xs text-muted-foreground">/{slugify(draft.slug.trim() || draft.name || "category")}</span>
          </span>
        </div>

        <Tabs value={editor.tab} onValueChange={(value) => onTab(value as EditorTab)}>
          <TabsList className="w-full">
            <TabsTrigger value="details">Details</TabsTrigger>
            <TabsTrigger value="rules">Auto-file rules</TabsTrigger>
            <TabsTrigger value="permissions">Permissions</TabsTrigger>
            {editing && editing.audit.length > 0 ? <TabsTrigger value="audit">Audit</TabsTrigger> : null}
          </TabsList>

          <TabsContent value="details" className="flex flex-col gap-4 pt-3">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="category-name">Name</Label>
                <Input id="category-name" autoFocus value={draft.name} placeholder="e.g. Games" onChange={(event) => set({ name: event.target.value })} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="category-slug">Slug</Label>
                <Input id="category-slug" value={draft.slug} placeholder={slugify(draft.name || "category")} onChange={(event) => set({ slug: event.target.value })} />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="category-description">Description</Label>
              <Textarea id="category-description" rows={2} value={draft.description} placeholder="What belongs in this folder?" onChange={(event) => set({ description: event.target.value })} />
            </div>
            <div>
              <span className="mb-1.5 block text-sm font-medium">Colour</span>
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Folder colour">
                {CATEGORY_COLOURS.map((colour) => (
                  <button
                    key={colour}
                    type="button"
                    aria-label={`Colour ${colour}`}
                    aria-pressed={draft.colour === colour}
                    className={cn("size-8 rounded-lg border shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", draft.colour === colour && "ring-2 ring-ring ring-offset-2")}
                    style={{ background: colour }}
                    onClick={() => set({ colour })}
                  />
                ))}
                <input
                  type="color"
                  aria-label="Custom folder colour"
                  className="h-8 w-12 cursor-pointer rounded-lg border bg-background p-0.5"
                  value={/^#[0-9a-f]{6}$/i.test(draft.colour) ? draft.colour : "#f59e0b"}
                  onChange={(event) => set({ colour: event.target.value })}
                />
                <Input aria-label="Folder colour value" className="w-32" value={draft.colour} onChange={(event) => set({ colour: event.target.value })} />
              </div>
            </div>
            <div>
              <span className="mb-1.5 block text-sm font-medium">Icon</span>
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Folder icon">
                {CATEGORY_ICONS.map((icon) => (
                  <button
                    key={icon}
                    type="button"
                    aria-label={`Icon ${icon}`}
                    aria-pressed={draft.icon === icon}
                    className={cn("flex size-9 items-center justify-center rounded-lg border text-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", draft.icon === icon && "border-primary bg-primary/10 ring-2 ring-primary/40")}
                    onClick={() => set({ icon })}
                  >
                    {icon}
                  </button>
                ))}
                <Input aria-label="Custom folder icon" className="w-20" maxLength={4} value={draft.icon} onChange={(event) => set({ icon: event.target.value })} />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="category-parent">Parent folder</Label>
                <select id="category-parent" value={draft.parentId} onChange={(event) => set({ parentId: event.target.value })}>
                  <option value="">Top level</option>
                  {parentOptions.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.icon ? `${category.icon} ` : ""}{category.name}{category.archived ? " (archived)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="category-order">Sort order</Label>
                <Input id="category-order" type="number" value={draft.sortOrder} onChange={(event) => set({ sortOrder: Number(event.target.value) })} />
              </div>
              <label className="flex items-end gap-2 pb-2 text-sm font-medium">
                <input type="checkbox" className="size-4 accent-primary" checked={draft.archived} onChange={(event) => set({ archived: event.target.checked })} />
                Archived
              </label>
            </div>
          </TabsContent>

          <TabsContent value="rules" className="flex flex-col gap-4 pt-3">
            <p className="text-sm text-muted-foreground">
              Matching projects are filed here automatically. Leave everything empty to file by hand only.
            </p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="category-contains">Project name contains (comma separated)</Label>
              <Input
                id="category-contains"
                value={containsText}
                placeholder="e.g. kart, bounce, reel"
                onChange={(event) => {
                  setContainsText(event.target.value);
                  setRules({ nameContains: parseList(event.target.value) });
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="category-ticket-categories">Ticket categories (comma separated)</Label>
              <Input
                id="category-ticket-categories"
                value={ticketCategoriesText}
                placeholder="e.g. defects, features"
                onChange={(event) => {
                  setTicketCategoriesText(event.target.value);
                  setRules({ ticketCategories: parseList(event.target.value) });
                }}
              />
            </div>
            <ToggleChips
              label="Agents working on the project"
              options={agentKeys.map((key) => ({ value: key, label: agentLabel(key) }))}
              selected={draft.rules.agents}
              onToggle={(value) => setRules({ agents: toggleIn(draft.rules.agents, value) })}
            />
            <ToggleChips
              label="Agent products"
              options={products.map((name) => ({ value: name, label: name }))}
              selected={draft.rules.products}
              onToggle={(value) => setRules({ products: toggleIn(draft.rules.products, value) })}
            />
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" className="size-4 accent-primary" checked={draft.rules.allowMultiple} onChange={(event) => setRules({ allowMultiple: event.target.checked })} />
                Allow a project in multiple folders
              </label>
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" className="size-4 accent-primary" checked={draft.rules.requireApproval} onChange={(event) => setRules({ requireApproval: event.target.checked })} />
                Require approval before auto-filing
              </label>
            </div>
            <div className="rounded-xl border bg-muted/30 px-3 py-2.5 text-sm" role="status">
              {rulesAreEmpty(draft.rules) ? (
                <span className="text-muted-foreground">No rules — nothing auto-files here.</span>
              ) : (
                <>
                  <strong>{preview.length}</strong> current {preview.length === 1 ? "project matches" : "projects match"}
                  {preview.length > 0 ? <span className="text-muted-foreground">: {preview.slice(0, 8).map((project) => project.name ?? project.id).join(", ")}{preview.length > 8 ? `, +${preview.length - 8} more` : ""}</span> : null}
                  <span className="block text-xs text-muted-foreground">Preview uses each project’s top agents; the server has the final say.</span>
                  {draft.rules.includeProjectIds.length + draft.rules.excludeProjectIds.length + draft.rules.includeAgents.length + draft.rules.includeProducts.length > 0 ? (
                    <span className="block text-xs text-muted-foreground">
                      Explicit include/exclude lists set via the API are preserved when you save.
                    </span>
                  ) : null}
                </>
              )}
            </div>
          </TabsContent>

          <TabsContent value="permissions" className="flex flex-col gap-4 pt-3">
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">Default level</span>
                <LevelSelect
                  label="Default permission level"
                  value={draft.permissions.defaultLevel}
                  onChange={(value) => setPermissions({ defaultLevel: value as PermissionLevel })}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">Signed-in humans</span>
                <LevelSelect
                  label="Signed-in humans permission level"
                  value={draft.permissions.humansLevel}
                  onChange={(value) => setPermissions({ humansLevel: value as PermissionLevel })}
                />
              </div>
              <label className="flex items-center gap-2 pb-2 text-sm font-medium">
                <input type="checkbox" className="size-4 accent-primary" checked={draft.permissions.inherit} onChange={(event) => setPermissions({ inherit: event.target.checked })} />
                Inherit from parent folder
              </label>
            </div>
            <div>
              <span className="mb-1.5 block text-sm font-medium">Per-agent levels</span>
              {levelMapEditor("agents", agentKeys.map((key) => ({ value: key, label: agentLabel(key) })))}
            </div>
            <div>
              <span className="mb-1.5 block text-sm font-medium">Per-product levels</span>
              {levelMapEditor("products", products.map((name) => ({ value: name, label: name })))}
            </div>
            <p className="text-xs text-muted-foreground">
              Levels run none → view → edit → manage. “Inherit” falls back to the product level, then the parent folder, then the default.
            </p>
          </TabsContent>

          {editing && editing.audit.length > 0 ? (
            <TabsContent value="audit" className="pt-3">
              <AuditList entries={editing.audit} />
            </TabsContent>
          ) : null}
        </Tabs>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !draft.name.trim()} onClick={onSave}>
            {editing ? "Save folder" : "Create folder"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
