import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_VAULT_SYSTEMS,
  SECRET_CATEGORIES,
  SECRET_ENVIRONMENTS,
  VAULT_GRANT_CAPABILITIES,
  parseEnvBulkInput,
  type SecretAuditEntryView,
  type SecretCategory,
  type SecretEnvironment,
  type SecretGrantView,
  type SecretMetadataView,
  type VaultExportBundle,
  type VaultGrantCapability,
  type VaultSystemView,
} from "@pm/core";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  History,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { adminHeaders } from "@/lib/api";

interface SecretsListResponse {
  configured: boolean;
  total: number;
  limit: number;
  offset: number;
  secrets: SecretMetadataView[];
  facets: {
    systems: Record<string, number>;
    categories: Record<string, number>;
    environments: Record<string, number>;
    projects: Record<string, number>;
    tags: Record<string, number>;
    expiringSoon: number;
    overdueRotation: number;
    nameOnly: number;
    revoked: number;
  };
}

interface AuditResponse {
  total: number;
  limit: number;
  offset: number;
  entries: SecretAuditEntryView[];
  unusualRevealAlert?: boolean;
}

interface VaultHealthResponse {
  ok: boolean;
  configured: boolean;
  dedicatedKey: boolean;
  keyId: string;
  encVersion: number;
  decryptProbeOk: boolean;
  decryptProbeError?: string;
  auditWritable: boolean;
  counts: {
    total: number;
    nameOnly: number;
    revoked: number;
    expiringSoon: number;
    overdueRotation: number;
    recentDenied: number;
    recentReveals: number;
  };
}

interface RevealedSecret {
  id: string;
  key: string;
  name: string;
  value: string;
  valueHint: string;
  keyVersion: number;
  rotatedAt: string | null;
  expiresAt: string | null;
}

const CATEGORY_LABELS: Record<SecretCategory, string> = {
  api_key: "API key",
  oauth: "OAuth",
  database: "Database",
  webhook: "Webhook",
  ssh: "SSH key",
  certificate: "Certificate",
  env: "Env var",
  password: "Password",
  other: "Other",
};

const ENV_LABELS: Record<SecretEnvironment, string> = {
  production: "Production",
  staging: "Staging",
  development: "Development",
  shared: "Shared",
};

const ENV_TONE: Record<SecretEnvironment, string> = {
  production: "border-rose-500/30 bg-rose-500/10 text-rose-300",
  staging: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  development: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  shared: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
};

const REVEAL_TIMEOUT_SECONDS = 30;
const KNOWN_AGENTS = ["grok", "muse", "antigravity", "dot", "slopbot", "persona-bot", "masterb8er"];

function formatRelative(iso: string | null): string {
  if (!iso) return "Never";
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms) || ms < 0) return iso.slice(0, 10);
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return iso.slice(0, 10);
}

function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(adminHeaders())) headers.set(k, v);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return fetch(url, { ...init, headers, credentials: "include" });
}

function statusBadge(item: SecretMetadataView) {
  switch (item.rotationStatus) {
    case "revoked":
      return <Badge variant="outline" className="border-zinc-500/40 bg-zinc-500/10 text-zinc-400">Revoked</Badge>;
    case "name_only":
      return <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-300">Name only</Badge>;
    case "expired":
      return <Badge variant="outline" className="border-rose-500/40 bg-rose-500/10 text-rose-300">Expired</Badge>;
    case "expiring_soon":
      return <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-300">Expiring soon</Badge>;
    case "rotation_overdue":
      return <Badge variant="outline" className="border-rose-500/40 bg-rose-500/10 text-rose-300">Rotation overdue</Badge>;
    case "rotation_due":
      return <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-300">Rotation due</Badge>;
    default:
      return null;
  }
}

export function SecretsView() {
  const { requestConfirm, confirmDialog } = useConfirmDialog();
  const [tab, setTab] = useState("vault");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<SecretsListResponse | null>(null);
  const [systems, setSystems] = useState<VaultSystemView[]>([...DEFAULT_VAULT_SYSTEMS]);
  const [grants, setGrants] = useState<SecretGrantView[]>([]);
  const [audit, setAudit] = useState<AuditResponse | null>(null);
  const [health, setHealth] = useState<VaultHealthResponse | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [envFilter, setEnvFilter] = useState<string>("all");
  const [catFilter, setCatFilter] = useState<string>("all");
  const [quickFilter, setQuickFilter] = useState<"all" | "expiring" | "overdue" | "name_only" | "client_exposed" | "revoked">("all");
  const [expandedSystems, setExpandedSystems] = useState<Record<string, boolean>>({});
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});

  // Editor modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<SecretMetadataView | null>(null);
  const [formKey, setFormKey] = useState("");
  const [formName, setFormName] = useState("");
  const [formValue, setFormValue] = useState("");
  const [formSystem, setFormSystem] = useState("cloudflare");
  const [formCategory, setFormCategory] = useState<SecretCategory>("api_key");
  const [formEnv, setFormEnv] = useState<SecretEnvironment>("production");
  const [formProject, setFormProject] = useState("");
  const [formScopes, setFormScopes] = useState("");
  const [formOwner, setFormOwner] = useState("");
  const [formTags, setFormTags] = useState("");
  const [formExtLoc, setFormExtLoc] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formCadence, setFormCadence] = useState("");
  const [formExpiry, setFormExpiry] = useState("");
  const [saving, setSaving] = useState(false);

  // Reveal modal (with auto-hide countdown & step-up confirmation)
  const [revealed, setRevealed] = useState<RevealedSecret | null>(null);
  const [revealSecondsLeft, setRevealSecondsLeft] = useState(0);
  const revealTimerRef = useRef<number | null>(null);
  const clipboardTimerRef = useRef<number | null>(null);

  // Grant modal
  const [grantTarget, setGrantTarget] = useState<SecretMetadataView | null>(null);
  const [grantAgent, setGrantAgent] = useState("grok");
  const [grantCaps, setGrantCaps] = useState<VaultGrantCapability[]>(["use"]);
  const [grantExpiry, setGrantExpiry] = useState("");
  const [grantNote, setGrantNote] = useState("");

  // Import / Inventory / Export / Restore state
  const [bulkEnvText, setBulkEnvText] = useState("");
  const [bulkSystem, setBulkSystem] = useState("cloudflare");
  const [bulkEnv, setBulkEnv] = useState<SecretEnvironment>("production");
  const [bulkProject, setBulkProject] = useState("");
  const [bulkMode, setBulkMode] = useState<"skip" | "overwrite">("skip");
  const [invNamesText, setInvNamesText] = useState("");
  const [invSystem, setInvSystem] = useState("github");
  const [invEnv, setInvEnv] = useState<SecretEnvironment>("production");
  const [invProject, setInvProject] = useState("");
  const [invLocation, setInvLocation] = useState("");
  const [batchJson, setBatchJson] = useState("");
  const [batchStatus, setBatchStatus] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [exportPass, setExportPass] = useState("");
  const [restorePass, setRestorePass] = useState("");
  const [restoreJson, setRestoreJson] = useState("");

  // Audit filter
  const [auditAction, setAuditAction] = useState("all");
  const [auditActor, setAuditActor] = useState("");

  const clearReveal = useCallback(() => {
    setRevealed(null);
    setRevealSecondsLeft(0);
    if (revealTimerRef.current) {
      window.clearInterval(revealTimerRef.current);
      revealTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearReveal();
      if (clipboardTimerRef.current) window.clearTimeout(clipboardTimerRef.current);
    };
  }, [clearReveal]);

  const loadSecrets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const firstRes = await authFetch("/api/secrets?limit=200&offset=0");
      if (!firstRes.ok) {
        const body = await firstRes.json().catch(() => ({ error: `HTTP ${firstRes.status}` }));
        throw new Error((body as { error?: string }).error ?? `HTTP ${firstRes.status}`);
      }
      const firstJson = (await firstRes.json()) as SecretsListResponse;
      const allSecrets = [...firstJson.secrets];
      let offset = allSecrets.length;
      while (offset < firstJson.total && firstJson.secrets.length > 0 && offset < 2000) {
        const pageRes = await authFetch(`/api/secrets?limit=200&offset=${offset}`);
        if (!pageRes.ok) break;
        const pageJson = (await pageRes.json()) as SecretsListResponse;
        if (pageJson.secrets.length === 0) break;
        allSecrets.push(...pageJson.secrets);
        offset += pageJson.secrets.length;
      }
      setData({ ...firstJson, secrets: allSecrets });
      const sysRes = await authFetch("/api/secrets/systems");
      if (sysRes.ok) {
        const sysJson = (await sysRes.json()) as { systems: VaultSystemView[] };
        if (sysJson.systems.length > 0) setSystems(sysJson.systems);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load vault");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadGrants = useCallback(async () => {
    const res = await authFetch("/api/secrets/grants");
    if (res.ok) {
      const json = (await res.json()) as { grants: SecretGrantView[] };
      setGrants(json.grants);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    const params = new URLSearchParams({ limit: "100" });
    if (auditAction !== "all") params.set("action", auditAction);
    if (auditActor.trim()) params.set("actor", auditActor.trim());
    const res = await authFetch(`/api/secrets/audit?${params.toString()}`);
    if (res.ok) setAudit((await res.json()) as AuditResponse);
  }, [auditAction, auditActor]);

  const loadHealth = useCallback(async () => {
    const res = await authFetch("/api/secrets/health");
    if (res.ok) setHealth((await res.json()) as VaultHealthResponse);
  }, []);

  useEffect(() => {
    void loadSecrets();
  }, [loadSecrets]);

  useEffect(() => {
    if (tab === "grants") void loadGrants();
    if (tab === "audit") void loadAudit();
    if (tab === "health") void loadHealth();
  }, [tab, loadGrants, loadAudit, loadHealth]);

  const systemMap = useMemo(() => {
    const map = new Map<string, VaultSystemView>();
    for (const sys of systems) map.set(sys.slug, sys);
    return map;
  }, [systems]);

  const isClientExposedName = (key: string) => /^VITE_.*(SECRET|TOKEN|API_KEY|PASSWORD)/i.test(key);
  const displayKeyName = (key: string) => key.split("__")[0] || key;

  const nameOnlyCount = data?.facets.nameOnly ?? 0;
  const storedCount = Math.max(0, (data?.total ?? 0) - nameOnlyCount);
  const editingNameOnly = editing?.valueStatus === "name_only";

  const clientExposedCount = useMemo(
    () => (data?.secrets ?? []).filter((item) => isClientExposedName(item.key)).length,
    [data],
  );

  const filteredSecrets = useMemo(() => {
    const items = data?.secrets ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (envFilter !== "all" && item.environment !== envFilter) return false;
      if (catFilter !== "all" && item.category !== catFilter) return false;
      if (quickFilter === "expiring" && item.rotationStatus !== "expiring_soon" && item.rotationStatus !== "expired") return false;
      if (quickFilter === "overdue" && item.rotationStatus !== "rotation_due" && item.rotationStatus !== "rotation_overdue") return false;
      if (quickFilter === "name_only" && item.valueStatus !== "name_only") return false;
      if (quickFilter === "client_exposed" && !isClientExposedName(item.key)) return false;
      if (quickFilter === "revoked" && !item.revokedAt) return false;
      if (q) {
        const hay = `${item.key} ${item.name} ${item.systemSlug} ${item.projectSlug ?? ""} ${item.externalLocation ?? ""} ${item.scopes.join(" ")} ${item.tags.join(" ")} ${item.description ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, search, envFilter, catFilter, quickFilter]);

  const groupedBySystem = useMemo(() => {
    const groups = new Map<string, SecretMetadataView[]>();
    for (const item of filteredSecrets) {
      const slug = item.systemSlug || "other";
      const list = groups.get(slug) ?? [];
      list.push(item);
      groups.set(slug, list);
    }
    return Array.from(groups.entries()).sort((a, b) => {
      const oa = systemMap.get(a[0])?.sortOrder ?? 500;
      const ob = systemMap.get(b[0])?.sortOrder ?? 500;
      return oa - ob || a[0].localeCompare(b[0]);
    });
  }, [filteredSecrets, systemMap]);

  const bulkPreview = useMemo(() => (bulkEnvText.trim() ? parseEnvBulkInput(bulkEnvText) : { entries: [], errors: [] }), [bulkEnvText]);

  const openCreate = (presetSystem?: string) => {
    setEditing(null);
    setFormKey("");
    setFormName("");
    setFormValue("");
    setFormSystem(presetSystem ?? "cloudflare");
    setFormCategory("api_key");
    setFormEnv("production");
    setFormProject("");
    setFormScopes("");
    setFormOwner("");
    setFormTags("");
    setFormExtLoc("");
    setFormDesc("");
    setFormCadence("");
    setFormExpiry("");
    setEditorOpen(true);
  };

  const openEdit = (item: SecretMetadataView) => {
    setEditing(item);
    setFormKey(item.key);
    setFormName(item.name);
    setFormValue("");
    setFormSystem(item.systemSlug || "other");
    setFormCategory(item.category);
    setFormEnv(item.environment);
    setFormProject(item.projectSlug ?? "");
    setFormScopes(item.scopes.join(", "));
    setFormOwner(item.owner ?? "");
    setFormTags(item.tags.join(", "));
    setFormExtLoc(item.externalLocation ?? "");
    setFormDesc(item.description ?? "");
    setFormCadence(item.rotationCadenceDays ? String(item.rotationCadenceDays) : "");
    setFormExpiry(item.expiresAt ? item.expiresAt.slice(0, 10) : "");
    setEditorOpen(true);
  };

  const handleSave = async () => {
    if (!editing && (!formKey.trim() || !formValue)) {
      toast.error("Key and secret value are required");
      return;
    }
    if (editingNameOnly && !formValue) {
      toast.error("Paste the secret value — it is required to fill this name-only entry");
      return;
    }
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: formName.trim() || formKey.trim(),
        systemSlug: formSystem,
        category: formCategory,
        environment: formEnv,
        projectSlug: formProject.trim() || null,
        scopes: formScopes.split(",").map((s) => s.trim()).filter(Boolean),
        owner: formOwner.trim() || null,
        tags: formTags.split(",").map((t) => t.trim()).filter(Boolean),
        externalLocation: formExtLoc.trim() || null,
        description: formDesc.trim() || null,
        rotationCadenceDays: formCadence.trim() ? Number(formCadence) : null,
        expiresAt: formExpiry.trim() ? new Date(formExpiry).toISOString() : null,
      };
      if (formValue) payload.value = formValue;
      const url = editing ? `/api/secrets/${encodeURIComponent(editing.key)}` : "/api/secrets";
      const method = editing ? "PATCH" : "POST";
      if (!editing) payload.key = formKey.trim();

      const res = await authFetch(url, { method, body: JSON.stringify(payload) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json as { error?: string }).error ?? `HTTP ${res.status}`);
      toast.success(editingNameOnly ? "Value stored (envelope encrypted) — entry is now revealable/copyable" : editing ? (formValue ? "Secret rotated" : "Metadata updated") : "Secret stored (envelope encrypted)");
      setFormValue("");
      setEditorOpen(false);
      await loadSecrets();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleReveal = async (item: SecretMetadataView) => {
    const ok = await requestConfirm({
      title: `Reveal ${item.key}?`,
      description: `This decrypts the value in memory for ${REVEAL_TIMEOUT_SECONDS} seconds and records an audit entry.`,
      confirmLabel: "Reveal value",
    });
    if (!ok) return;
    try {
      const res = await authFetch(`/api/secrets/${encodeURIComponent(item.key)}/value`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json as { error?: string }).error ?? `HTTP ${res.status}`);
      clearReveal();
      setRevealed(json as RevealedSecret);
      setRevealSecondsLeft(REVEAL_TIMEOUT_SECONDS);
      revealTimerRef.current = window.setInterval(() => {
        setRevealSecondsLeft((prev) => {
          if (prev <= 1) {
            clearReveal();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reveal failed");
    }
  };

  const handleCopyWithoutReveal = async (item: SecretMetadataView) => {
    try {
      const res = await authFetch(`/api/secrets/${encodeURIComponent(item.key)}/value?copy=1`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json as { error?: string }).error ?? `HTTP ${res.status}`);
      const val = (json as RevealedSecret).value;
      await navigator.clipboard.writeText(val);
      toast.success(`Copied ${item.key} (auto-clears in 30s)`);
      if (clipboardTimerRef.current) window.clearTimeout(clipboardTimerRef.current);
      clipboardTimerRef.current = window.setTimeout(() => {
        void navigator.clipboard.writeText("").catch(() => undefined);
      }, 30_000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Copy failed");
    }
  };

  const handleRevokeSecret = async (item: SecretMetadataView) => {
    const ok = await requestConfirm({
      title: `Revoke ${item.key}?`,
      description: "Future reveals and agent pulls will be blocked until you rotate in a new value.",
      confirmLabel: "Revoke",
      destructive: true,
    });
    if (!ok) return;
    const res = await authFetch(`/api/secrets/${encodeURIComponent(item.key)}/revoke`, { method: "POST" });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      toast.error((json as { error?: string }).error ?? "Revoke failed");
      return;
    }
    toast.success(`Revoked ${item.key}`);
    await loadSecrets();
  };

  const handleDeleteSecret = async (item: SecretMetadataView) => {
    const ok = await requestConfirm({
      title: `Permanently delete ${item.key}?`,
      description: "Removes metadata, encrypted value, and all grants. This cannot be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    const res = await authFetch(`/api/secrets/${encodeURIComponent(item.key)}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Delete failed");
      return;
    }
    toast.success(`Deleted ${item.key}`);
    await loadSecrets();
  };

  const handleCreateGrant = async () => {
    if (!grantTarget) return;
    const res = await authFetch(`/api/secrets/${encodeURIComponent(grantTarget.key)}/grants`, {
      method: "POST",
      body: JSON.stringify({
        agentKey: grantAgent,
        capabilities: grantCaps,
        expiresAt: grantExpiry.trim() ? new Date(grantExpiry).toISOString() : null,
        note: grantNote.trim() || null,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error((json as { error?: string }).error ?? "Grant failed");
      return;
    }
    toast.success(`Granted ${grantAgent} access to ${grantTarget.key}`);
    setGrantTarget(null);
    setGrantNote("");
    setGrantExpiry("");
    await loadGrants();
  };

  const handleRevokeGrant = async (g: SecretGrantView) => {
    if (!g.secretKey) return;
    const res = await authFetch(
      `/api/secrets/${encodeURIComponent(g.secretKey)}/grants/${encodeURIComponent(g.id)}`,
      { method: "DELETE" },
    );
    if (!res.ok) {
      toast.error("Failed to revoke grant");
      return;
    }
    toast.success(`Revoked ${g.agentKey} grant`);
    await loadGrants();
  };

  const handleBulkImport = async () => {
    const res = await authFetch("/api/secrets/import", {
      method: "POST",
      body: JSON.stringify({
        envText: bulkEnvText,
        mode: bulkMode,
        systemSlug: bulkSystem,
        environment: bulkEnv,
        projectSlug: bulkProject.trim() || null,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { created?: number; updated?: number; filled?: number; skipped?: number; error?: string };
    if (!res.ok) {
      toast.error(json.error ?? "Import failed");
      return;
    }
    toast.success(`Imported: ${json.created ?? 0} created, ${json.filled ?? 0} name-only filled, ${json.updated ?? 0} updated, ${json.skipped ?? 0} skipped`);
    setBulkEnvText("");
    await loadSecrets();
  };

  const handleInventoryImport = async () => {
    const res = await authFetch("/api/secrets/inventory", {
      method: "POST",
      body: JSON.stringify({
        namesText: invNamesText,
        systemSlug: invSystem,
        environment: invEnv,
        projectSlug: invProject.trim() || null,
        externalLocation: invLocation.trim() || null,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { created?: number; skipped?: number; error?: string };
    if (!res.ok) {
      toast.error(json.error ?? "Inventory import failed");
      return;
    }
    toast.success(`Inventory added: ${json.created ?? 0} names (${json.skipped ?? 0} already present)`);
    setInvNamesText("");
    await loadSecrets();
  };

  const handleBatchInventoryImport = async () => {
    setBatchRunning(true);
    setBatchStatus("Parsing JSON groups…");
    try {
      const parsed = JSON.parse(batchJson) as Array<{
        systemSlug?: string;
        environment?: SecretEnvironment;
        projectSlug?: string | null;
        externalLocation?: string | null;
        category?: SecretCategory;
        tags?: string[];
        names?: string[];
      }>;
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error("Expected a non-empty JSON array of inventory groups");
      }
      let created = 0;
      let skipped = 0;
      let failed = 0;
      const seen = new Set((data?.secrets ?? []).map((s) => s.key.toLowerCase()));
      const keyRe = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;

      for (let i = 0; i < parsed.length; i += 1) {
        const g = parsed[i]!;
        const names: string[] = [];
        for (const raw of g.names ?? []) {
          let base = String(raw).trim();
          if (!keyRe.test(base)) {
            base = base.replace(/[^A-Za-z0-9._/-]+/g, "_").replace(/^[^A-Za-z0-9]+/, "").replace(/_+/g, "_").replace(/_$/, "").slice(0, 120);
          }
          if (!keyRe.test(base)) continue;
          let key = base;
          if (seen.has(key.toLowerCase())) {
            const ctx = [g.projectSlug, g.environment === "production" ? "prod" : g.environment === "development" ? "dev" : g.environment]
              .filter(Boolean).join("_").toUpperCase().replace(/[^A-Z0-9._/-]+/g, "_");
            key = `${base}__${ctx}`.slice(0, 120);
            let n = 2;
            while (seen.has(key.toLowerCase())) {
              key = `${base}__${ctx}_${n}`.slice(0, 120);
              n += 1;
            }
          }
          seen.add(key.toLowerCase());
          names.push(key);
        }
        if (names.length === 0) continue;
        setBatchStatus(`Importing group ${i + 1}/${parsed.length} (${created} created, ${skipped} skipped)…`);
        const res = await authFetch("/api/secrets/inventory", {
          method: "POST",
          body: JSON.stringify({
            systemSlug: g.systemSlug ?? "other",
            environment: g.environment ?? "production",
            projectSlug: g.projectSlug ?? null,
            externalLocation: g.externalLocation ?? null,
            category: g.category ?? "env",
            tags: g.tags ?? ["inventory"],
            names,
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as { created?: number; skipped?: number };
          created += json.created ?? 0;
          skipped += json.skipped ?? 0;
        } else {
          failed += 1;
        }
      }
      setBatchStatus(`Done: ${created} created, ${skipped} skipped, ${failed} groups failed.`);
      toast.success(`Batch import complete: ${created} created`);
      setBatchJson("");
      await loadSecrets();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Batch import failed";
      setBatchStatus(`Error: ${msg}`);
      toast.error(msg);
    } finally {
      setBatchRunning(false);
    }
  };

  const handleExport = async () => {
    if (exportPass.length < 12) {
      toast.error("Passphrase must be at least 12 characters");
      return;
    }
    const res = await authFetch("/api/secrets/export", {
      method: "POST",
      body: JSON.stringify({ passphrase: exportPass }),
    });
    const json = (await res.json().catch(() => ({}))) as { bundle?: VaultExportBundle; error?: string };
    if (!res.ok || !json.bundle) {
      toast.error(json.error ?? "Export failed");
      return;
    }
    const blob = new Blob([JSON.stringify(json.bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `projects-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setExportPass("");
    toast.success(`Exported ${json.bundle.entryCount} encrypted entries`);
  };

  const handleRestore = async (dryRun: boolean) => {
    try {
      const bundle = JSON.parse(restoreJson) as VaultExportBundle;
      const res = await authFetch("/api/secrets/restore", {
        method: "POST",
        body: JSON.stringify({ passphrase: restorePass, bundle, mode: "skip", dryRun }),
      });
      const json = (await res.json().catch(() => ({}))) as { total?: number; created?: number; filled?: number; skipped?: number; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Restore failed");
      toast.success(
        dryRun
          ? `Dry run: ${json.created ?? 0} would be created, ${json.filled ?? 0} name-only filled, ${json.skipped ?? 0} skipped (of ${json.total ?? 0})`
          : `Restored: ${json.created ?? 0} created, ${json.filled ?? 0} name-only filled, ${json.skipped ?? 0} skipped`,
      );
      if (!dryRun) {
        setRestorePass("");
        setRestoreJson("");
        await loadSecrets();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid bundle JSON");
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Lock className="h-6 w-6 text-primary" />
            Credential Vault
          </h1>
          <p className="text-sm text-muted-foreground">
            Owner-only by default · envelope-encrypted per secret (AES-256-GCM + DEK/KEK + AAD) · audited access
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void loadSecrets()} disabled={loading}>
            <RefreshCw className={`mr-1.5 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => openCreate()}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add key
          </Button>
        </div>
      </div>

      {data && !data.configured && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Encryption key not configured yet. Set <code>SECRETS_ENCRYPTION_KEY</code> (min 32 chars) in Worker secrets before storing values.
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {data && data.total > 0 && (
        <div data-motion-card className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 transition-all">
          <KeyRound className="h-5 w-5 shrink-0 text-amber-300" />
          <div className="min-w-0 flex-1 text-sm">
            <span className="font-medium">{storedCount} stored</span>
            <span className="text-muted-foreground"> (real values, reveal/copy works) · </span>
            <span className="font-medium text-amber-200">{nameOnlyCount} name-only</span>
            <span className="text-muted-foreground">
              {" "}(inventory names with no value yet). Fill them one by one with <strong className="text-foreground">Add value</strong>,
              or paste a whole <code>.env</code> in Import / Backup — bulk import fills matching name-only entries and never overwrites a stored value unless you choose Overwrite.
            </span>
          </div>
          <div className="flex gap-2">
            {nameOnlyCount > 0 && (
              <Button size="sm" variant="outline" className="transition-all hover:-translate-y-px" onClick={() => { setTab("vault"); setQuickFilter("name_only"); }}>
                Show name-only ({nameOnlyCount})
              </Button>
            )}
            <Button size="sm" className="transition-all hover:-translate-y-px" onClick={() => setTab("transfer")}>
              <Upload className="mr-1.5 h-3.5 w-3.5" />Import .env to fill
            </Button>
          </div>
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="vault"><KeyRound className="mr-1.5 h-3.5 w-3.5" />Vault ({data?.total ?? 0})</TabsTrigger>
          <TabsTrigger value="grants"><Shield className="mr-1.5 h-3.5 w-3.5" />Grants</TabsTrigger>
          <TabsTrigger value="audit"><History className="mr-1.5 h-3.5 w-3.5" />Audit log</TabsTrigger>
          <TabsTrigger value="transfer"><Upload className="mr-1.5 h-3.5 w-3.5" />Import / Backup</TabsTrigger>
          <TabsTrigger value="health"><ShieldCheck className="mr-1.5 h-3.5 w-3.5" />Health</TabsTrigger>
        </TabsList>

        <TabsContent value="vault" className="space-y-4">
          {/* Search & quick chips */}
          <div className="flex flex-col gap-3 rounded-xl border bg-card/60 p-3 md:flex-row md:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search key, system, project, scope, tag…"
                className="pl-8"
              />
            </div>
            <Select value={envFilter} onValueChange={setEnvFilter}>
              <SelectTrigger className="w-full md:w-36"><SelectValue placeholder="Env" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All envs</SelectItem>
                {SECRET_ENVIRONMENTS.map((e) => <SelectItem key={e} value={e}>{ENV_LABELS[e]}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={catFilter} onValueChange={setCatFilter}>
              <SelectTrigger className="w-full md:w-36"><SelectValue placeholder="Type" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {SECRET_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{CATEGORY_LABELS[c]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                ["all", `All (${data?.total ?? 0})`],
                ["expiring", `Expiring (${data?.facets.expiringSoon ?? 0})`],
                ["overdue", `Rotation due (${data?.facets.overdueRotation ?? 0})`],
                ["name_only", `Name only (${data?.facets.nameOnly ?? 0})`],
                ...(clientExposedCount > 0 ? [["client_exposed", `Client-exposed VITE_ (${clientExposedCount})`] as const] : []),
                ["revoked", `Revoked (${data?.facets.revoked ?? 0})`],
              ] as const
            ).map(([id, label]) => (
              <Button
                key={id}
                size="sm"
                variant={quickFilter === id ? "default" : "outline"}
                className="h-7 rounded-full px-3 text-xs transition-all"
                onClick={() => setQuickFilter(id)}
              >
                {label}
              </Button>
            ))}
            {groupedBySystem.length > 0 && (
              <div className="ml-auto flex gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    const next: Record<string, boolean> = {};
                    for (const [s] of groupedBySystem) next[s] = true;
                    setExpandedSystems(next);
                  }}
                >
                  Expand all
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    const next: Record<string, boolean> = {};
                    for (const [s] of groupedBySystem) next[s] = false;
                    setExpandedSystems(next);
                    setExpandedProjects({});
                  }}
                >
                  Collapse all
                </Button>
              </div>
            )}
          </div>

          {/* Per-system -> per-project collapsible folder tree */}
          {loading && !data ? (
            <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">Loading vault…</div>
          ) : groupedBySystem.length === 0 ? (
            <div className="rounded-xl border border-dashed p-10 text-center">
              <KeyRound className="mx-auto mb-2 h-8 w-8 text-muted-foreground/60" />
              <p className="font-medium">No secrets match your filter</p>
              <p className="mt-1 text-sm text-muted-foreground">Add a key or import secret names from GitHub / Cloudflare.</p>
              <Button size="sm" className="mt-4" onClick={() => openCreate()}>
                <Plus className="mr-1.5 h-4 w-4" />Add first key
              </Button>
            </div>
          ) : (
            <div className="bits-stagger space-y-3">
              {groupedBySystem.map(([slug, items]) => {
                const sys = systemMap.get(slug);
                const defaultOpen = Boolean(search.trim()) || quickFilter !== "all" || filteredSecrets.length <= 40;
                const isOpen = expandedSystems[slug] ?? defaultOpen;
                const byProject = new Map<string, SecretMetadataView[]>();
                for (const item of items) {
                  const pKey = item.projectSlug || "account-wide";
                  const pList = byProject.get(pKey) ?? [];
                  pList.push(item);
                  byProject.set(pKey, pList);
                }
                const projectEntries = Array.from(byProject.entries()).sort((a, b) => a[0].localeCompare(b[0]));
                return (
                  <div key={slug} data-motion-card className="overflow-hidden rounded-xl border bg-card/70 transition-all">
                    <button
                      type="button"
                      onClick={() => setExpandedSystems((prev) => ({ ...prev, [slug]: !isOpen }))}
                      className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-accent/40"
                    >
                      <div className="flex items-center gap-2.5">
                        {isOpen ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                        {isOpen ? <FolderOpen className="h-4 w-4 text-primary" /> : <Folder className="h-4 w-4 text-muted-foreground" />}
                        <span className="font-medium">{sys?.name ?? slug}</span>
                        <Badge variant="secondary" className="text-xs">{items.length}</Badge>
                        {projectEntries.length > 1 && (
                          <span className="text-xs text-muted-foreground">{projectEntries.length} projects</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {sys?.rotationUrl && (
                          <a
                            href={sys.rotationUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                          >
                            Rotate docs <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={(e) => { e.stopPropagation(); openCreate(slug); }}
                        >
                          <Plus className="mr-1 h-3 w-3" />Add
                        </Button>
                      </div>
                    </button>

                    {isOpen && (
                      <div className="divide-y border-t">
                        {projectEntries.map(([projName, projItems]) => {
                          const projId = `${slug}:${projName}`;
                          const projDefaultOpen = projectEntries.length <= 2 || Boolean(search.trim()) || quickFilter !== "all";
                          const projOpen = expandedProjects[projId] ?? projDefaultOpen;
                          return (
                            <div key={projId}>
                              {projectEntries.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedProjects((prev) => ({ ...prev, [projId]: !projOpen }))}
                                  className="flex w-full items-center gap-2 bg-muted/25 px-6 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/30 hover:text-foreground"
                                >
                                  {projOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                  <span>{projName === "account-wide" ? "Account-wide / General" : projName}</span>
                                  <Badge variant="outline" className="h-4 px-1.5 text-[10px]">{projItems.length}</Badge>
                                </button>
                              )}
                              {projOpen && (
                                <div className="divide-y">
                                  {projItems.map((item) => (
                                    <div key={item.id} className="flex flex-col gap-2 px-4 py-2.5 transition-colors hover:bg-accent/25 md:flex-row md:items-center md:justify-between md:pl-8">
                                      <div className="min-w-0 space-y-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <code className="font-mono text-sm font-semibold" title={item.key}>{displayKeyName(item.key)}</code>
                                          <Badge variant="outline" className={`text-[11px] ${ENV_TONE[item.environment]}`}>
                                            {ENV_LABELS[item.environment]}
                                          </Badge>
                                          <Badge variant="outline" className="text-[11px]">{CATEGORY_LABELS[item.category]}</Badge>
                                          {isClientExposedName(item.key) && (
                                            <Badge variant="outline" className="border-rose-500/50 bg-rose-500/15 text-[11px] text-rose-300">
                                              Client-exposed?
                                            </Badge>
                                          )}
                                          {statusBadge(item)}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                                          <span className="font-mono">{item.valueHint}</span>
                                          {item.externalLocation && <span className="truncate max-w-md">{item.externalLocation}</span>}
                                          {item.valueStatus === "stored" && <span>v{item.keyVersion} · Last used: {formatRelative(item.lastAccessedAt)}</span>}
                                          {item.expiresAt && <span>Expires: {item.expiresAt.slice(0, 10)}</span>}
                                        </div>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1">
                                        {item.valueStatus === "stored" && !item.revokedAt && (
                                          <>
                                            <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void handleReveal(item)}>
                                              <Eye className="mr-1 h-3.5 w-3.5" />Reveal
                                            </Button>
                                            <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void handleCopyWithoutReveal(item)}>
                                              <Copy className="mr-1 h-3.5 w-3.5" />Copy
                                            </Button>
                                          </>
                                        )}
                                        {item.valueStatus === "name_only" && !item.revokedAt && (
                                          <Button size="sm" className="h-7 px-2.5 text-xs font-medium transition-all hover:-translate-y-px" onClick={() => openEdit(item)}>
                                            <KeyRound className="mr-1 h-3.5 w-3.5" />Add value
                                          </Button>
                                        )}
                                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => { setGrantTarget(item); setGrantCaps(["use"]); }}>
                                          <UserPlus className="mr-1 h-3.5 w-3.5" />Grant
                                        </Button>
                                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => openEdit(item)}>
                                          <Pencil className="h-3.5 w-3.5" />
                                        </Button>
                                        {!item.revokedAt && (
                                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-amber-400 hover:text-amber-300" onClick={() => void handleRevokeSecret(item)}>
                                            Revoke
                                          </Button>
                                        )}
                                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-rose-400 hover:text-rose-300" onClick={() => void handleDeleteSecret(item)}>
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </Button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="grants" className="space-y-4">
          <div className="rounded-xl border bg-card/70 p-4">
            <h2 className="font-medium">Per-key agent grants</h2>
            <p className="text-sm text-muted-foreground">Owner-only by default. Agents without an active grant receive 403 on metadata and values.</p>
            <div className="mt-4 divide-y">
              {grants.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No agent grants created yet.</p>
              ) : (
                grants.map((g) => (
                  <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <Badge variant="secondary">{g.agentKey}</Badge>
                        <code className="font-mono text-xs">{g.secretKey ?? g.secretId}</code>
                        {g.revokedAt && <Badge variant="outline" className="text-zinc-400">Revoked</Badge>}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Capabilities: {g.capabilities.join(", ")} · Expires: {g.expiresAt ? g.expiresAt.slice(0, 10) : "Never"}
                      </p>
                    </div>
                    {!g.revokedAt && (
                      <Button size="sm" variant="outline" className="h-7 text-xs text-rose-400" onClick={() => void handleRevokeGrant(g)}>
                        Revoke immediately
                      </Button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="audit" className="space-y-4">
          {audit?.unusualRevealAlert && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
              <AlertTriangle className="h-4 w-4" />
              Unusual reveal volume detected in the last 15 minutes.
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Input value={auditActor} onChange={(e) => setAuditActor(e.target.value)} placeholder="Filter by actor…" className="w-48" />
            <Select value={auditAction} onValueChange={setAuditAction}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All actions</SelectItem>
                {["create", "update", "rotate", "read", "copy", "revoke", "grant", "grant_revoke", "bulk_import", "inventory_import", "export", "restore", "rewrap", "delete", "denied"].map((a) => (
                  <SelectItem key={a} value={a}>{a}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={() => void loadAudit()}>Apply</Button>
          </div>
          <div className="divide-y rounded-xl border bg-card/70">
            {(audit?.entries ?? []).length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">No audit entries found.</p>
            ) : (
              audit?.entries.map((entry) => (
                <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className={entry.outcome === "error" ? "border-rose-500/40 text-rose-300" : ""}>{entry.action}</Badge>
                    <code className="font-mono">{entry.secretKey}</code>
                    <span className="text-muted-foreground">by {entry.actorType}:{entry.actorId} ({entry.via})</span>
                  </div>
                  <span className="text-muted-foreground">{entry.createdAt.replace("T", " ").slice(0, 19)}</span>
                </div>
              ))
            )}
          </div>
        </TabsContent>

        <TabsContent value="transfer" className="grid gap-4 md:grid-cols-2">
          <div className="space-y-3 rounded-xl border bg-card/70 p-4 md:col-span-2">
            <h3 className="font-medium">Batch JSON inventory import (names only)</h3>
            <p className="text-xs text-muted-foreground">
              Paste a JSON array of inventory groups (such as the normalized <code>PRJ-2557</code> export). Duplicate names across projects/envs are auto-disambiguated so nothing is silently skipped.
            </p>
            <Textarea
              rows={5}
              value={batchJson}
              onChange={(e) => setBatchJson(e.target.value)}
              placeholder='[{"systemSlug":"cloudflare","environment":"production","projectSlug":"bgr8-api","externalLocation":"Cloudflare Worker: bgr8-api","category":"api_key","names":["BETTER_AUTH_SECRET"]}]'
              className="font-mono text-xs"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{batchStatus ?? "Ready"}</span>
              <Button size="sm" onClick={() => void handleBatchInventoryImport()} disabled={!batchJson.trim() || batchRunning}>
                {batchRunning ? "Importing…" : "Import all JSON groups"}
              </Button>
            </div>
          </div>

          <div className="space-y-3 rounded-xl border bg-card/70 p-4">
            <h3 className="font-medium">Inventory import (names only)</h3>
            <p className="text-xs text-muted-foreground">Import GitHub Actions/Cloudflare secret names without values. Clearly marked <em>Name only — value not imported</em>.</p>
            <div className="grid grid-cols-2 gap-2">
              <Select value={invSystem} onValueChange={setInvSystem}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{systems.map((s) => <SelectItem key={s.slug} value={s.slug}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={invEnv} onValueChange={(v) => setInvEnv(v as SecretEnvironment)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{SECRET_ENVIRONMENTS.map((e) => <SelectItem key={e} value={e}>{ENV_LABELS[e]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Input value={invProject} onChange={(e) => setInvProject(e.target.value)} placeholder="Project slug (optional)" />
            <Input value={invLocation} onChange={(e) => setInvLocation(e.target.value)} placeholder="External location (e.g. GitHub repo Actions secrets)" />
            <Textarea rows={4} value={invNamesText} onChange={(e) => setInvNamesText(e.target.value)} placeholder={"API_TOKEN\nDATABASE_URL\nWEBHOOK_SECRET"} />
            <Button size="sm" onClick={() => void handleInventoryImport()} disabled={!invNamesText.trim()}>Import names</Button>
          </div>

          <div className="space-y-3 rounded-xl border bg-card/70 p-4">
            <h3 className="font-medium">Bulk .env import — fill name-only entries</h3>
            <p className="text-xs text-muted-foreground">
              Paste `.env` lines to envelope-encrypt and store real values. Matching <strong>name-only</strong> inventory entries are filled in;
              new keys are created. In the default mode a value that is already stored is never overwritten.
            </p>
            <div className="grid grid-cols-3 gap-2">
              <Select value={bulkSystem} onValueChange={setBulkSystem}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{systems.map((s) => <SelectItem key={s.slug} value={s.slug}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={bulkEnv} onValueChange={(v) => setBulkEnv(v as SecretEnvironment)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{SECRET_ENVIRONMENTS.map((e) => <SelectItem key={e} value={e}>{ENV_LABELS[e]}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={bulkMode} onValueChange={(v) => setBulkMode(v as "skip" | "overwrite")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="skip">Fill name-only + add new (never overwrite stored)</SelectItem>
                  <SelectItem value="overwrite">Overwrite existing values too</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Input value={bulkProject} onChange={(e) => setBulkProject(e.target.value)} placeholder="Project slug (optional)" />
            <Textarea rows={4} value={bulkEnvText} onChange={(e) => setBulkEnvText(e.target.value)} placeholder="KEY=value" />
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Parsed: {bulkPreview.entries.length} entries · {bulkPreview.errors.length} errors</span>
              <Button size="sm" onClick={() => void handleBulkImport()} disabled={bulkPreview.entries.length === 0}>Import values</Button>
            </div>
          </div>

          <div className="space-y-3 rounded-xl border bg-card/70 p-4">
            <h3 className="flex items-center gap-1.5 font-medium"><Download className="h-4 w-4" />Encrypted backup export</h3>
            <p className="text-xs text-muted-foreground">Exports `pm-vault-export-v1` encrypted with PBKDF2-SHA-256 (600k iterations) + AES-256-GCM. Zero plaintext in output.</p>
            <Input type="password" value={exportPass} onChange={(e) => setExportPass(e.target.value)} placeholder="Passphrase (min 12 chars)" />
            <Button size="sm" onClick={() => void handleExport()} disabled={exportPass.length < 12}>Download encrypted backup</Button>
          </div>

          <div className="space-y-3 rounded-xl border bg-card/70 p-4">
            <h3 className="font-medium">Restore from encrypted backup</h3>
            <Input type="password" value={restorePass} onChange={(e) => setRestorePass(e.target.value)} placeholder="Backup passphrase" />
            <Textarea rows={4} value={restoreJson} onChange={(e) => setRestoreJson(e.target.value)} placeholder="Paste pm-vault-export-v1 JSON…" />
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void handleRestore(true)} disabled={!restoreJson.trim() || restorePass.length < 12}>Dry run</Button>
              <Button size="sm" onClick={() => void handleRestore(false)} disabled={!restoreJson.trim() || restorePass.length < 12}>Restore</Button>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="health" className="space-y-4">
          {!health ? (
            <div className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Loading vault health…</div>
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              <div data-motion-card className="rounded-xl border bg-card/70 p-4">
                <div className="flex items-center gap-2 font-medium">
                  {health.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <AlertTriangle className="h-4 w-4 text-rose-400" />}
                  Crypto Probe
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  v{health.encVersion} envelope · keyId: <code>{health.keyId}</code> · {health.dedicatedKey ? "Dedicated KEK" : "Fallback TOKEN_ENCRYPTION_KEY"}
                </p>
              </div>
              <div data-motion-card className="rounded-xl border bg-card/70 p-4">
                <div className="font-medium">Vault Inventory</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {health.counts.total} total · {health.counts.nameOnly} name-only · {health.counts.revoked} revoked
                </p>
              </div>
              <div data-motion-card className="rounded-xl border bg-card/70 p-4">
                <div className="font-medium">Attention (24h)</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {health.counts.expiringSoon} expiring · {health.counts.overdueRotation} due rotation · {health.counts.recentDenied} denied
                </p>
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Add / Edit / Rotate Dialog */}
      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingNameOnly ? `Add value for ${editing?.key}` : editing ? `Edit / Rotate ${editing.key}` : "Add credential"}</DialogTitle>
            <DialogDescription>
              {editingNameOnly
                ? "This entry is name-only (inventory) — no value is stored yet, so reveal/copy cannot work. Paste the real value below; it is envelope-encrypted server-side and the entry becomes stored."
                : "Values are envelope-encrypted server-side with a unique per-secret DEK and AAD binding."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            {!editing && (
              <div className="space-y-1">
                <Label>Key</Label>
                <Input value={formKey} onChange={(e) => setFormKey(e.target.value)} placeholder="CLOUDFLARE_API_TOKEN" className="font-mono" />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Display name</Label>
                <Input value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="Cloudflare deploy token" />
              </div>
              <div className="space-y-1">
                <Label>System</Label>
                <Select value={formSystem} onValueChange={setFormSystem}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{systems.map((s) => <SelectItem key={s.slug} value={s.slug}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label>{editingNameOnly ? "Secret value (required)" : editing ? "New value (leave blank to keep current)" : "Secret value (required)"}</Label>
              <Textarea
                rows={2}
                value={formValue}
                onChange={(e) => setFormValue(e.target.value)}
                placeholder={editingNameOnly ? `Paste the real value for ${editing?.key}…` : "Paste secret value…"}
                className="font-mono text-xs transition-all focus-visible:ring-2"
                required={editingNameOnly || !editing}
                autoFocus={editingNameOnly}
              />
              {editingNameOnly && (
                <p className="text-xs text-amber-200/90">Never paste this value in chat or a ticket — only here (or via bulk .env import).</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Environment</Label>
                <Select value={formEnv} onValueChange={(v) => setFormEnv(v as SecretEnvironment)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{SECRET_ENVIRONMENTS.map((e) => <SelectItem key={e} value={e}>{ENV_LABELS[e]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Category</Label>
                <Select value={formCategory} onValueChange={(v) => setFormCategory(v as SecretCategory)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{SECRET_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{CATEGORY_LABELS[c]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1"><Label>Project slug</Label><Input value={formProject} onChange={(e) => setFormProject(e.target.value)} placeholder="project-management" /></div>
              <div className="space-y-1"><Label>Owner</Label><Input value={formOwner} onChange={(e) => setFormOwner(e.target.value)} placeholder="humza" /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1"><Label>Rotation cadence (days)</Label><Input type="number" value={formCadence} onChange={(e) => setFormCadence(e.target.value)} placeholder="90" /></div>
              <div className="space-y-1"><Label>Expiry date</Label><Input type="date" value={formExpiry} onChange={(e) => setFormExpiry(e.target.value)} /></div>
            </div>
            <div className="space-y-1"><Label>Scopes (comma-separated)</Label><Input value={formScopes} onChange={(e) => setFormScopes(e.target.value)} placeholder="workers:write, r2:read" /></div>
            <div className="space-y-1"><Label>External location</Label><Input value={formExtLoc} onChange={(e) => setFormExtLoc(e.target.value)} placeholder="Cloudflare Worker secret" /></div>
            <div className="space-y-1"><Label>Tags (comma-separated)</Label><Input value={formTags} onChange={(e) => setFormTags(e.target.value)} placeholder="infra, deploy" /></div>
            <div className="space-y-1"><Label>Notes</Label><Input value={formDesc} onChange={(e) => setFormDesc(e.target.value)} placeholder="Where it is used" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditorOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleSave()} disabled={saving || (editingNameOnly && !formValue)} className="transition-all hover:-translate-y-px">
              {saving ? "Saving…" : editingNameOnly ? "Store value (encrypted)" : editing ? "Save / Rotate" : "Store encrypted"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Secure Reveal Dialog (auto-hide timer) */}
      <Dialog open={Boolean(revealed)} onOpenChange={(open) => { if (!open) clearReveal(); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-2">
              <code className="font-mono text-base">{revealed?.key}</code>
              <Badge variant="outline" className="text-xs">Auto-hides in {revealSecondsLeft}s</Badge>
            </DialogTitle>
            <DialogDescription>This reveal is audited. Value is cleared from memory when closed.</DialogDescription>
          </DialogHeader>
          {revealed && (
            <div className="space-y-3">
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-lg border bg-muted/50 p-3 font-mono text-xs select-all">
                {revealed.value}
              </pre>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => {
                  void navigator.clipboard.writeText(revealed.value);
                  toast.success("Copied (auto-clears in 30s)");
                  if (clipboardTimerRef.current) window.clearTimeout(clipboardTimerRef.current);
                  clipboardTimerRef.current = window.setTimeout(() => {
                    void navigator.clipboard.writeText("").catch(() => undefined);
                  }, 30_000);
                }}>
                  <Copy className="mr-1.5 h-3.5 w-3.5" />Copy
                </Button>
                <Button size="sm" onClick={clearReveal}><EyeOff className="mr-1.5 h-3.5 w-3.5" />Hide now</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Grant Agent Access Dialog */}
      <Dialog open={Boolean(grantTarget)} onOpenChange={(open) => { if (!open) setGrantTarget(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Grant access to <code className="font-mono text-sm">{grantTarget?.key}</code></DialogTitle>
            <DialogDescription>Explicit per-key grant only. Revoke anytime in the Grants tab.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label>Agent</Label>
              <Select value={grantAgent} onValueChange={setGrantAgent}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{KNOWN_AGENTS.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Capabilities</Label>
              <div className="flex flex-wrap gap-1.5">
                {VAULT_GRANT_CAPABILITIES.map((cap) => {
                  const active = grantCaps.includes(cap);
                  return (
                    <Button
                      key={cap}
                      type="button"
                      size="sm"
                      variant={active ? "default" : "outline"}
                      className="h-7 px-2.5 text-xs"
                      onClick={() => setGrantCaps((prev) => active ? prev.filter((c) => c !== cap) : [...prev, cap])}
                    >
                      {cap}
                    </Button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1"><Label>Expiry date (optional)</Label><Input type="date" value={grantExpiry} onChange={(e) => setGrantExpiry(e.target.value)} /></div>
            <div className="space-y-1"><Label>Note</Label><Input value={grantNote} onChange={(e) => setGrantNote(e.target.value)} placeholder="Why this agent needs access" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGrantTarget(null)}>Cancel</Button>
            <Button onClick={() => void handleCreateGrant()} disabled={grantCaps.length === 0}>Create grant</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {confirmDialog}
    </div>
  );
}

export const SecretsPage = SecretsView;
