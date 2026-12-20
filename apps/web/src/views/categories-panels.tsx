import { Archive, ArrowDown, Check, ExternalLink, FolderOpen, Layers, Plus, RotateCcw, Search, ShieldCheck, Sparkles } from "@/components/animate-ui";
import { AGENT_IDENTITIES, AGENT_PRODUCTS } from "@pm/core";
import { ArrowUp, FolderPlus, GripVertical, Pencil, Trash2, X } from "lucide-react";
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


export function AuditList({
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

export function ContentsPanel({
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

export function LevelSelect({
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

export function ToggleChips({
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
                "rounded-full border px-2.5 py-1 text-xs font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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

export function EditorDialog({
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
            <div className="bits-stagger grid gap-4 sm:grid-cols-2">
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
            <div className="bits-stagger grid gap-4 sm:grid-cols-3">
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
