import { Archive, ArrowDown, Check, ExternalLink, FolderOpen, Layers, Plus, RotateCcw, Search, ShieldCheck, Sparkles } from "@/components/animate-ui";
import { AGENT_IDENTITIES, AGENT_PRODUCTS } from "@pm/core";
import { ArrowUp, FolderPlus, GripVertical, Pencil, Trash2, X } from "lucide-react";
import { useMemo, useState, type DragEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { CollapsibleSection } from "@/components/collapsible-section";
import { Folder } from "@/components/folder";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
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

import { AuditList, ContentsPanel, EditorDialog } from "./categories-panels";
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
  const { requestConfirm, confirmDialog } = useConfirmDialog();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<CategoryFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(params.get("category"));
  const [openId, setOpenId] = useState<string | null>(params.get("category"));
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [checkedCategories, setCheckedCategories] = useState<ReadonlySet<string>>(new Set());
  const [fileSearch, setFileSearch] = useState("");
  const [fileSelected, setFileSelected] = useState<ReadonlySet<string>>(new Set());
  const [fileUncategorisedOnly, setFileUncategorisedOnly] = useState(false);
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
    () =>
      uncategorisedIds(
        response,
        projects.map((project) => project.id),
      ),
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
  const selected = selectedId ? (categoryById.get(selectedId) ?? null) : null;
  const picked = pickedId ? (projectById.get(pickedId) ?? null) : null;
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
          : error instanceof Error
            ? error.message
            : "Request failed",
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

  /** One-tap filing (PRJ-985): exclusive move via the bulk assign endpoint. */
  async function tapAssign(projectIds: string[], category: Category) {
    if (projectIds.length === 0) return;
    const ok = await write(
      `tap-${category.id}`,
      () => post("/api/categories/assign", { categoryId: category.id, projectIds, exclusive: true }),
      projectIds.length === 1 ? `${projectName(projectIds[0]!)} → ${category.name}` : `${projectIds.length} projects → ${category.name}`,
    );
    if (ok) setFileSelected(new Set());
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
      () =>
        editor.editing
          ? post(`/api/categories/${encodeURIComponent(editor.editing.id)}`, payload, "PATCH")
          : post("/api/categories", payload),
      editor.editing ? `Saved ${editor.draft.name.trim()}` : `Created folder ${editor.draft.name.trim()}`,
    );
    if (ok) setEditor(null);
  }

  async function deleteCategory(category: Category) {
    const confirmed = await requestConfirm({
      title: "Permanently delete folder?",
      description: `Permanently delete the “${category.name}” folder? Projects inside it are not deleted, and sub-folders move to top level. Archive instead if you might want it back.`,
      confirmLabel: "Delete folder",
      destructive: true,
    });
    if (!confirmed) return;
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
      action === "set-colour"
        ? { ids, action, colour: bulkColour }
        : action === "set-parent"
          ? { ids, action, parentId: bulkParent || null }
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
      onDragEnd: () => {
        setDragId(null);
        setDropId(null);
      },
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
    return (
      <Page title="Categories">
        <ErrorState message={projectsQuery.error} />
      </Page>
    );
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
              {category.icon ? `${category.icon} ` : ""}
              {category.name}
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
          {...dropProps(category.id, (projectId) => {
            if (!category.archived) void assign([projectId], category, "add");
          })}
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
            <span aria-hidden className="text-base leading-none">
              {category.icon ?? "📁"}
            </span>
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
                <button
                  type="button"
                  className="text-xs font-medium text-primary underline-offset-2 hover:underline"
                  onClick={() => select(category)}
                >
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
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Add a sub-folder inside ${category.name}`}
              title="Add sub-folder"
              onClick={() => openEditor(null, "details", category.id)}
            >
              <FolderPlus className="size-4" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Move ${category.name} earlier`}
              title="Move earlier"
              disabled={busy !== null}
              onClick={() => void reorder(category, -1)}
            >
              <ArrowUp className="size-4" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Move ${category.name} later`}
              title="Move later"
              disabled={busy !== null}
              onClick={() => void reorder(category, 1)}
            >
              <ArrowDown className="size-4" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`${category.archived ? "Restore" : "Archive"} ${category.name}`}
              title={category.archived ? "Restore" : "Archive"}
              disabled={busy !== null}
              onClick={() => void archiveToggle(category)}
            >
              {category.archived ? <RotateCcw className="size-4" /> : <Archive className="size-4" />}
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Delete ${category.name}`}
              title="Permanently delete folder"
              disabled={busy !== null}
              onClick={() => void deleteCategory(category)}
            >
              <Trash2 className="size-4 text-destructive" />
            </Button>
            <Link
              to={`/projects?category=${encodeURIComponent(category.id)}`}
              className="ml-auto text-xs font-medium text-primary underline-offset-2 hover:underline"
            >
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
      description="Organise projects into folders. Tap a category chip on any project row to file it in one tap — drag and menus still work too."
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
          Could not load categories ({categoriesQuery.error}). Your projects are below; folder actions will start working once the
          categories API responds.
        </div>
      ) : null}

      <div className="bits-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          compact
          label="Folders"
          value={activeCategories.length}
          hint={`${categories.length - activeCategories.length} archived`}
          icon={<Layers className="size-4" />}
          tone="info"
        />
        <KpiCard
          compact
          label="Filed projects"
          value={`${filedCount}/${projects.length}`}
          hint={projects.length ? `${Math.round((filedCount / projects.length) * 100)}% organised` : undefined}
          icon={<FolderOpen className="size-4" />}
          tone="success"
        />
        <KpiCard
          compact
          label="Uncategorised"
          value={uncategorised.length}
          hint={uncategorised.length ? "Tap a chip below to file them" : "Everything is filed"}
          icon={<Sparkles className="size-4" />}
          tone={uncategorised.length ? "warning" : "success"}
        />
        <KpiCard
          compact
          label="Auto-file rules"
          value={categories.filter((c) => !rulesAreEmpty(c.rules)).length}
          hint="Folders with rules"
          icon={<ShieldCheck className="size-4" />}
        />
      </div>

      <ToolbarCard>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1 sm:max-w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-8"
              aria-label="Search folders and filed projects"
              placeholder="Search folders or projects…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <select aria-label="Filter folders" value={filter} onChange={(event) => setFilter(event.target.value as CategoryFilter)}>
            <option value="all">All folders</option>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
            <option value="filled">With projects</option>
            <option value="empty">Empty</option>
          </select>
          <span className="text-xs text-muted-foreground tabular-nums">
            {visible.length} of {categories.length} shown
          </span>
          {checkedCategories.size > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto" role="group" aria-label="Bulk folder actions">
              <span className="text-xs font-medium">{checkedCategories.size} selected</span>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void bulk("archive")}>
                Archive
              </Button>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void bulk("restore")}>
                Restore
              </Button>
              <input
                type="color"
                aria-label="Bulk folder colour"
                className="h-7 w-10 cursor-pointer rounded border bg-background p-0.5"
                value={bulkColour}
                onChange={(event) => setBulkColour(event.target.value)}
              />
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void bulk("set-colour")}>
                Set colour
              </Button>
              <select aria-label="Bulk parent folder" value={bulkParent} onChange={(event) => setBulkParent(event.target.value)}>
                <option value="">Top level</option>
                {categories
                  .filter((category) => !checkedCategories.has(category.id))
                  .map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
              </select>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void bulk("set-parent")}>
                Set parent
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCheckedCategories(new Set())}>
                Clear
              </Button>
            </div>
          ) : null}
        </div>
      </ToolbarCard>

      <CollapsibleSection
        aria-label="File projects"
        collapseKey="categories:file-projects"
        className="gap-3 rounded-2xl border bg-card p-4 shadow-xs"
        contentClassName="gap-3"
        header={
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-2">
            <h2 className="font-semibold tracking-tight">File projects</h2>
            <p className="text-xs text-muted-foreground">
              Tap a category chip on a row to move that project — one tap, no menus, no dragging. Tick rows, then tap a chip in the sticky bar
              to file them in bulk.
            </p>
          </div>
        }
      >
        <div className="sticky top-16 z-10 flex flex-col gap-2 rounded-xl border bg-background/95 p-2.5 shadow-xs backdrop-blur">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1 sm:max-w-72">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-8"
                aria-label="Search projects to file"
                placeholder="Search projects…"
                value={fileSearch}
                onChange={(event) => setFileSearch(event.target.value)}
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs font-medium">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={fileUncategorisedOnly}
                onChange={(event) => setFileUncategorisedOnly(event.target.checked)}
              />
              Uncategorised only ({uncategorised.length})
            </label>
            <span className="text-xs text-muted-foreground tabular-nums" role="status">
              {fileSelected.size > 0 ? `${fileSelected.size} selected — tap a category:` : "No rows selected"}
            </span>
            {fileSelected.size > 0 ? (
              <Button size="sm" variant="ghost" onClick={() => setFileSelected(new Set())}>
                Clear
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Bulk file selected projects into a category">
            {[...activeCategories]
              .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
              .map((category) => (
                <button
                  key={category.id}
                  type="button"
                  disabled={busy !== null || fileSelected.size === 0}
                  onClick={() => void tapAssign([...fileSelected], category)}
                  className="min-h-11 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
                  style={{ borderColor: category.colour ?? undefined }}
                >
                  {category.icon ? `${category.icon} ` : ""}
                  {category.name}
                  <span className="ml-1 tabular-nums opacity-70">{category.projectCount}</span>
                </button>
              ))}
          </div>
        </div>
        <ul className="mt-2 divide-y">
          {[...projects]
            .sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id))
            .filter((project) => {
              if (fileUncategorisedOnly && !uncategorised.includes(project.id)) return false;
              const q = fileSearch.trim().toLowerCase();
              return !q || (project.name ?? project.id).toLowerCase().includes(q);
            })
            .map((project) => {
              const current = categoriesForProject(activeCategories, project.id);
              return (
                <li key={project.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
                  <label className="flex min-w-44 flex-1 items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${project.name ?? project.id} for bulk filing`}
                      className="size-4 shrink-0 accent-primary"
                      checked={fileSelected.has(project.id)}
                      onChange={() => setFileSelected(toggleId(fileSelected, project.id))}
                    />
                    <span className="min-w-0 truncate text-sm font-medium">{project.name ?? project.id}</span>
                    {current.length === 0 ? <Badge variant="outline">Uncategorised</Badge> : null}
                  </label>
                  <div className="flex flex-wrap gap-1" role="group" aria-label={`File ${project.name ?? project.id} into a category`}>
                    {[...activeCategories]
                      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
                      .map((category) => {
                        const isCurrent = current.some((entry) => entry.id === category.id);
                        return (
                          <button
                            key={category.id}
                            type="button"
                            aria-pressed={isCurrent}
                            disabled={busy !== null || isCurrent}
                            title={
                              isCurrent
                                ? `${project.name ?? project.id} is in ${category.name}`
                                : `Move ${project.name ?? project.id} to ${category.name}`
                            }
                            onClick={() => void tapAssign([project.id], category)}
                            className={cn(
                              "min-h-11 rounded-full border px-3 py-1 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              isCurrent ? "border-transparent text-white" : "hover:border-primary disabled:opacity-50",
                            )}
                            style={
                              isCurrent
                                ? { backgroundColor: category.colour ?? "var(--primary)" }
                                : { borderColor: category.colour ?? undefined }
                            }
                          >
                            {category.name}
                          </button>
                        );
                      })}
                  </div>
                </li>
              );
            })}
        </ul>
      </CollapsibleSection>

      {picked ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/50 bg-primary/10 px-4 py-2.5 text-sm"
          role="status"
        >
          <span>
            Picked up <strong>{picked.name ?? picked.id}</strong> — file it in:
          </span>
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
                {"  ".repeat(depthById.get(category.id) ?? 0)}
                {category.icon ? `${category.icon} ` : ""}
                {category.name}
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
          <CollapsibleSection
            aria-label="Uncategorised projects"
            collapseKey="categories:uncategorised"
            {...dropProps("__uncategorised", (projectId) => void unfile(projectId))}
            className={cn(
              "gap-3 rounded-2xl border border-dashed bg-muted/30 p-4",
              dropId === "__uncategorised" && "border-primary bg-primary/10 ring-2 ring-primary/40",
            )}
            contentClassName="gap-2"
            header={
              <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-2">
                <h2 className="font-semibold tracking-tight">Uncategorised tray</h2>
                <Badge variant="secondary" className="tabular-nums">
                  {uncategorised.length}
                </Badge>
                <p className="text-xs text-muted-foreground">
                  Drag projects from here onto a folder. Drag a filed project back here to unfile it.
                </p>
              </div>
            }
          >
            {uncategorised.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {uncategorised.map((id) => {
                  const project = projectById.get(id);
                  return project ? chip(project) : null;
                })}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">🎉 Every project is filed in a folder.</p>
            )}
          </CollapsibleSection>

          {categories.length === 0 && !categoriesQuery.error ? (
            <EmptyState
              title="No folders yet"
              description="Create your first category folder, or start with a starter set and drag projects in."
              action={
                <>
                  <Button onClick={() => openEditor(null)}>
                    <Plus className="size-4" /> New folder
                  </Button>
                  <Button variant="outline" disabled={busy !== null} onClick={() => void createStarters()}>
                    <Sparkles className="size-4" /> Add starter folders
                  </Button>
                </>
              }
            />
          ) : visible.length === 0 ? (
            <EmptyState title="No matching folders" description="Try clearing the search or choosing a different filter." />
          ) : (
            <section aria-label="Category folders" className="bits-stagger grid grid-cols-1 gap-4 md:grid-cols-2">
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
                <CardTitle className="flex items-center gap-2">
                  <FolderOpen className="size-4" /> Folder contents
                </CardTitle>
                <CardDescription>
                  Open a folder to bulk-add or remove projects, tune its auto-file rules and permissions, and see its audit trail.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 text-sm text-muted-foreground">
                <p>
                  Tip: folders can nest — use the sub-folder button on any folder. Rules can auto-file new projects by name, agent or
                  product, and permissions control who can view, edit or manage each folder.
                </p>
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
      {confirmDialog}
    </Page>
  );
}
