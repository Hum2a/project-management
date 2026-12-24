import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { SettingsNav, SettingsSection } from "@/components/settings-shell";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { agentLabel } from "@/lib/agents";
import { useSession } from "@/lib/session";

interface ProjectRef { id: string; name: string }
type ScopeKind = "legacy-unclassified" | "project-list" | "account-wide";
const SCOPE_SELECT = "h-11 rounded-md border border-input bg-background px-3 text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";
interface Credential {
  id: string;
  source: "account" | "operator";
  agent: string;
  label?: string | null;
  projects: ProjectRef[];
  status: string;
  createdAt?: string | null;
  expiresAt?: string | null;
  lastUsedAt?: string | null;
  createdBy?: string | null;
  copyable?: boolean;
  capabilities?: string[];
  scopeKind?: ScopeKind;
  /** Operator grant already converted into a copyable key. */
  superseded?: boolean;
}
interface Payload {
  enabled: boolean;
  endpoint: string;
  agents: string[];
  encryptionConfigured: boolean;
  explicitScopesEnabled?: boolean;
  projects: ProjectRef[];
  credentials: Credential[];
}

async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(json.error ?? "Request failed");
  return json;
}

const CAPABILITIES = [
  { key: "read", label: "Read", hint: "every read endpoint + granted-project queue tools" },
  { key: "write", label: "Write", hint: "every agent write endpoint (tickets, pings, swarm, …)" },
  { key: "admin", label: "Admin", hint: "admin endpoints + logs (owner account only)" },
  { key: "super_admin", label: "Super admin", hint: "session/account endpoints as you, incl. issuing keys" },
] as const;
const ALL_CAPABILITY_KEYS = CAPABILITIES.map((cap) => cap.key);
const GROKBOT_AGENTS = ["grok", "persona-bot", "masterb8er", "bgr8m8", "adens-bot", "slopbot", "lifesmart-junior"];

const day = (value?: string | null) => (value ? new Date(value).toLocaleDateString() : null);

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error("Copy failed — your browser blocked clipboard access.");
  }
}

/**
 * Settings > MCP keys (PRJ-1829). Owner-only: find every MCP credential,
 * copy an existing key again, issue a new one for an agent + projects,
 * rotate or revoke explicitly. Legacy operator grants are hash-only, so
 * they are listed with an explanation instead of a copy button.
 */
export function McpSettingsPage() {
  const { session } = useSession();
  const { requestConfirm, confirmDialog } = useConfirmDialog();
  const [data, setData] = useState<Payload | null>(null);
  const [agent, setAgent] = useState("muse");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [newScope, setNewScope] = useState<"project-list" | "account-wide">("project-list");
  const [projectSearch, setProjectSearch] = useState("");
  const [revealed, setRevealed] = useState<{ agent: string; token: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editSelected, setEditSelected] = useState<Set<string>>(new Set());
  const [editScope, setEditScope] = useState<ScopeKind>("legacy-unclassified");
  const [editLabel, setEditLabel] = useState("");
  const [editExpiry, setEditExpiry] = useState("");
  const [convertedKeys, setConvertedKeys] = useState<{ agent: string; token: string }[]>([]);
  const [capabilities, setCapabilities] = useState<Set<string>>(new Set(ALL_CAPABILITY_KEYS));
  const [boardTokens, setBoardTokens] = useState<{ id: string; agent: string; label?: string | null; copyable?: boolean; lastUsedAt?: string | null }[]>([]);
  const [boardAgent, setBoardAgent] = useState("tepig");

  const signedIn = session.status === "signed-in" ? session : null;
  const owner = signedIn?.account.role === "owner";

  const load = useCallback(async () => {
    if (!owner) return;
    setData(await call<Payload>("/api/account/mcp-credentials"));
    const board = await call<{ tokens: typeof boardTokens }>("/api/account/tokens").catch(() => ({ tokens: [] }));
    setBoardTokens(board.tokens ?? []);
  }, [owner]);

  useEffect(() => {
    load().catch((error: Error) => toast.error(error.message));
  }, [load]);

  const act = (work: () => Promise<unknown>, done?: string) =>
    work()
      .then(() => {
        if (done) toast.success(done);
        return load();
      })
      .catch((error: Error) => toast.error(error.message));

  const visibleProjects = useMemo(() => {
    const query = projectSearch.trim().toLowerCase();
    return (data?.projects ?? []).filter((project) => !query || project.name.toLowerCase().includes(query));
  }, [data, projectSearch]);

  if (!signedIn) {
    return (
      <Page title="MCP keys" description="Sign-in is not switched on for this site.">
        <p className="text-sm text-muted-foreground">MCP keys appear here once the site owner turns on sign-in.</p>
      </Page>
    );
  }
  if (!owner) {
    return (
      <Page title="MCP keys" description="Only the account owner can see or manage MCP keys.">
        <SettingsNav />
        <p className="text-sm text-muted-foreground">Ask the account owner to issue or copy a key for your agent.</p>
      </Page>
    );
  }

  const toggle = (set: Set<string>, id: string, apply: (next: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    apply(next);
  };

  const issue = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const label = String(new FormData(form).get("label") ?? "").trim();
    const days = String(new FormData(form).get("expiresInDays") ?? "");
    const accountWide = data?.explicitScopesEnabled && newScope === "account-wide";
    if (!accountWide && selected.size === 0) {
      toast.error("Pick at least one project this key can read.");
      return;
    }
    void act(async () => {
      const issued = await call<{ agent: string; token: string }>("/api/account/mcp-credentials", "POST", {
        agent,
        ...(accountWide ? {} : { projectIds: [...selected] }),
        ...(data?.explicitScopesEnabled ? { scopeKind: newScope } : {}),
        capabilities: [...capabilities],
        ...(label ? { label } : {}),
        ...(days ? { expiresInDays: Number(days) } : {}),
      });
      setRevealed(issued);
      setSelected(new Set());
      setNewScope("project-list");
      form.reset();
      await copyText(issued.token, `MCP key for ${agentLabel(issued.agent)} issued and copied`);
    });
  };

  const endpoint = `${window.location.origin}${data?.endpoint ?? "/api/mcp"}`;

  return (
    <Page
      title="MCP keys"
      description="Manage individual MCP and board credentials, capabilities, project scope and expiry. Existing legacy keys stay in compatibility mode until explicitly classified."
    >
      <SettingsNav />
      {confirmDialog}
      <div className="grid max-w-3xl gap-4">
        <SettingsSection
          title="Connect an agent"
          description="Point the agent's MCP client at this endpoint with its key as a securely stored bearer header. Fixed project tools enforce selected projects; generic account endpoints require a compatible account-wide key."
        >
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-md bg-muted px-3 py-2 font-mono text-xs">{endpoint}</code>
            <Button size="sm" variant="outline" onClick={() => void copyText(endpoint, "MCP endpoint copied")}>
              Copy endpoint
            </Button>
          </div>
          {data && !data.enabled && (
            <p className="text-sm text-muted-foreground">
              MCP is switched off on this deployment (MCP_ENABLED), so keys will not work until the operator turns it on.
            </p>
          )}
          {data && !data.encryptionConfigured && (
            <p className="text-sm text-muted-foreground">
              TOKEN_ENCRYPTION_KEY is not set on this deployment, so new keys cannot be stored copyably. Ask the site
              owner to add that Worker secret, then issue the key here.
            </p>
          )}
        </SettingsSection>

        <SettingsSection
          title="Issue a new key"
          description="One key per agent installation. Capabilities default to everything; untick to restrict. A project list alone on a legacy key does not restrict generic account endpoints."
        >
          <form className="space-y-3" onSubmit={issue}>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Agent"
                value={agent}
                onChange={(event) => setAgent(event.target.value)}
                className="h-9 min-w-48 flex-1 rounded-md border border-input bg-background px-2 text-sm"
              >
                {(data?.agents ?? []).map((key) => (
                  <option key={key} value={key}>{agentLabel(key)}</option>
                ))}
              </select>
              <Label htmlFor="mcp-label" className="sr-only">Optional label</Label>
              <Input id="mcp-label" name="label" placeholder="Optional label (e.g. laptop)" maxLength={80} className="min-w-40 flex-1" />
              <select name="expiresInDays" aria-label="Key expiry" className="h-9 rounded-md border border-input bg-background px-2 text-sm" defaultValue="">
                <option value="">No expiry</option>
                <option value="30">Expires in 30 days</option>
                <option value="90">Expires in 90 days</option>
                <option value="365">Expires in 1 year</option>
              </select>
            </div>
            {data?.explicitScopesEnabled && (
              <div className="space-y-1">
                <Label htmlFor="mcp-new-scope">Credential scope</Label>
                <select id="mcp-new-scope" value={newScope} onChange={(e) => setNewScope(e.target.value as "project-list" | "account-wide")} className={SCOPE_SELECT}>
                  <option value="project-list">Explicit project list (fixed read tools only)</option>
                  <option value="account-wide">Entire account, including future projects</option>
                </select>
                <p className="text-sm text-muted-foreground">
                  {newScope === "project-list"
                    ? "Generic account endpoint calls are denied even with Write or Admin selected."
                    : "Generic account data endpoints follow capabilities; human session and provider webhook endpoints are never granted."}
                </p>
              </div>
            )}
            {!(data?.explicitScopesEnabled && newScope === "account-wide") && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">Projects this key can read</span>
                <span className="text-sm text-muted-foreground">{selected.size} selected</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(new Set(visibleProjects.map((p) => p.id)))}>
                  Select all shown
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                  Clear
                </Button>
              </div>
              <Label htmlFor="mcp-project-search" className="sr-only">Search projects</Label>
              <Input
                id="mcp-project-search"
                placeholder="Search projects…"
                value={projectSearch}
                onChange={(event) => setProjectSearch(event.target.value)}
              />
              <ul className="grid max-h-64 gap-1 overflow-y-auto pr-1 sm:grid-cols-2">
                {visibleProjects.map((project) => (
                  <li key={project.id}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50">
                      <input
                        type="checkbox"
                        checked={selected.has(project.id)}
                        onChange={() => toggle(selected, project.id, setSelected)}
                      />
                      <span className="min-w-0 truncate">{project.name}</span>
                    </label>
                  </li>
                ))}
              </ul>
              {visibleProjects.length === 0 && <p className="text-sm text-muted-foreground">No projects match.</p>}
            </div>
            )}
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Capabilities (all on by default)</legend>
              <div className="grid gap-1 sm:grid-cols-2">
                {CAPABILITIES.map((cap) => (
                  <label key={cap.key} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50">
                    <input type="checkbox" className="mt-1" checked={capabilities.has(cap.key)}
                      onChange={() => toggle(capabilities, cap.key, setCapabilities)} />
                    <span><strong>{cap.label}</strong><span className="block text-muted-foreground">{cap.hint}</span></span>
                  </label>
                ))}
              </div>
            </fieldset>
            <Button type="submit">Issue key & copy</Button>
          </form>
          {revealed && (
            <div role="status" className="space-y-2 rounded-md border border-border bg-muted p-3 text-sm">
              <p>
                Key for <strong>{agentLabel(revealed.agent)}</strong>. It is copied already, and you can copy it again
                from the list below — keep it in the agent's secure credential store, never in chat.
              </p>
              <code className="block break-all font-mono text-xs">{revealed.token}</code>
              <Button size="sm" variant="outline" onClick={() => void copyText(revealed.token, "MCP key copied")}>
                Copy key
              </Button>
            </div>
          )}
        </SettingsSection>

        <SettingsSection
          title="Grant all access"
          description="Optional bulk action — nothing changes until you tap it. Every existing Grokbot key (Mudkip, Persona Bot, Masterb8er, Bgr8m8, Adens Bot, Slopbot, LifeSmart Junior) gets all capabilities, every project and no expiry. Legacy operator grants for them are converted to copyable keys you can copy below."
        >
          {(() => {
            const grokKeys = (data?.credentials ?? []).filter((c) => GROKBOT_AGENTS.includes(c.agent));
            const dbCount = grokKeys.filter((c) => c.source === "account").length;
            const legacyCount = grokKeys.filter((c) => c.source === "operator" && !c.superseded).length;
            return (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">
                  {dbCount} Grokbot key{dbCount === 1 ? "" : "s"} to upgrade
                  {legacyCount ? ` · ${legacyCount} legacy grant${legacyCount === 1 ? "" : "s"} to convert` : ""}
                </span>
                <Button
                  disabled={!data || grokKeys.length === 0}
                  onClick={async () => {
                    const confirmed = await requestConfirm({
                      title: "Grant all access?",
                      description: "Every capability, every project, no expiry, for every Grokbot key. Legacy grants become new copyable keys.",
                      confirmLabel: "Grant all access",
                    });
                    if (!confirmed) return;
                    void act(async () => {
                      const result = await call<{ updated: unknown[]; converted: { agent: string; token: string }[] }>(
                        "/api/account/mcp-credentials/grant-all-access", "POST", { product: "Grokbot" },
                      );
                      setConvertedKeys(result.converted ?? []);
                      toast.success(`All access granted: ${result.updated.length} key(s) upgraded, ${(result.converted ?? []).length} legacy grant(s) converted`);
                    });
                  }}
                >
                  Grant all access to all Grokbot keys
                </Button>
              </div>
            );
          })()}
          {convertedKeys.length > 0 && (
            <div role="status" className="space-y-2 rounded-md border border-border bg-muted p-3 text-sm">
              <p>Converted legacy keys — copy each into that agent's credential store, then ask the operator to remove the old grant.</p>
              {convertedKeys.map((key) => (
                <div key={key.agent} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-40 flex-1 font-medium">{agentLabel(key.agent)}</span>
                  <code className="min-w-0 flex-1 break-all font-mono text-xs">{key.token}</code>
                  <Button size="sm" variant="outline" onClick={() => void copyText(key.token, `MCP key for ${agentLabel(key.agent)} copied`)}>
                    Copy key
                  </Button>
                </div>
              ))}
            </div>
          )}
        </SettingsSection>

        <SettingsSection
          title="Existing keys"
          description="Every MCP key for this account. Copy reuses the same key; rotate replaces it (the old key stops working); revoke switches it off."
        >
          {!data && <p className="text-sm text-muted-foreground">Loading…</p>}
          {data && data.credentials.length === 0 && (
            <p className="text-sm text-muted-foreground">No MCP keys yet. Issue one above and paste it into the agent's credential store.</p>
          )}
          <ul className="divide-y divide-border">
            {(data?.credentials ?? []).map((credential) => (
              <li key={credential.id} className="space-y-2 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-40 flex-1 font-medium">
                    {agentLabel(credential.agent)}
                    {credential.label ? <span className="font-normal text-muted-foreground"> · {credential.label}</span> : null}
                  </span>
                  <span className="capitalize text-muted-foreground">
                    {credential.superseded ? "Converted — use the new key" : credential.status}
                  </span>
                  {credential.source === "operator" && !credential.superseded && (
                    <Button
                      size="sm"
                      onClick={async () => {
                        const confirmed = await requestConfirm({
                          title: "Convert legacy grant?",
                          description: `Convert the legacy grant for ${agentLabel(credential.agent)} into a copyable key with all access? The old grant keeps working until the operator removes it.`,
                          confirmLabel: "Convert & copy",
                        });
                        if (!confirmed) return;
                        void act(async () => {
                          const issued = await call<{ agent: string; token: string }>(
                            "/api/account/mcp-credentials/legacy/convert", "POST", { legacyId: credential.id },
                          );
                          setRevealed(issued);
                          await copyText(issued.token, `Converted MCP key for ${agentLabel(issued.agent)} copied — update its credential store`);
                        });
                      }}
                    >
                      Convert to all-access key & copy
                    </Button>
                  )}
                  {credential.source === "account" && credential.copyable && (
                    <Button
                      size="sm"
                      onClick={() =>
                        void act(async () => {
                          const revealedKey = await call<{ agent: string; token: string }>(
                            `/api/account/mcp-credentials/${credential.id}/reveal`, "POST",
                          );
                          setRevealed(revealedKey);
                          await copyText(revealedKey.token, `MCP key for ${agentLabel(revealedKey.agent)} copied`);
                        })
                      }
                    >
                      Copy key
                    </Button>
                  )}
                  {credential.source === "account" && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditing(editing === credential.id ? null : credential.id);
                          setEditSelected(new Set(credential.projects.map((p) => p.id)));
                          setEditScope(credential.scopeKind ?? "legacy-unclassified");
                          setEditLabel(credential.label ?? "");
                          setEditExpiry("keep");
                        }}
                      >
                        Edit key
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const confirmed = await requestConfirm({
                            title: "Grant all access?",
                            description: data?.explicitScopesEnabled
                              ? `Grant account-wide access to ${agentLabel(credential.agent)}'s key, including future projects? Human-session routes remain excluded.`
                              : `Grant all access to ${agentLabel(credential.agent)}'s key? Every capability, every project, no expiry.`,
                            confirmLabel: "Grant all access",
                          });
                          if (!confirmed) return;
                          void act(() => call(`/api/account/mcp-credentials/${credential.id}`, "PATCH", {
                            capabilities: [...ALL_CAPABILITY_KEYS],
                            ...(data?.explicitScopesEnabled ? { scopeKind: "account-wide" }
                              : credential.scopeKind === "account-wide" ? {} : { projectIds: (data?.projects ?? []).map((p) => p.id) }),
                            expiresInDays: null,
                          }), `All access granted to ${agentLabel(credential.agent)}`);
                        }}
                      >
                        Grant all access
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const confirmed = await requestConfirm({
                            title: "Rotate MCP key?",
                            description: `Rotate the MCP key for ${agentLabel(credential.agent)}? The old key stops working immediately.`,
                            confirmLabel: "Rotate key",
                            destructive: true,
                          });
                          if (!confirmed) return;
                          void act(async () => {
                            const rotated = await call<{ agent: string; token: string }>(
                              `/api/account/mcp-credentials/${credential.id}/rotate`, "POST",
                            );
                            setRevealed(rotated);
                            await copyText(rotated.token, "New MCP key copied — update the agent's credential store");
                          });
                        }}
                      >
                        Rotate
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          const confirmed = await requestConfirm({
                            title: "Revoke MCP key?",
                            description: `Revoke the MCP key for ${agentLabel(credential.agent)}? That agent loses MCP access.`,
                            confirmLabel: "Revoke key",
                            destructive: true,
                          });
                          if (!confirmed) return;
                          void act(() => call(`/api/account/mcp-credentials/${credential.id}`, "DELETE"), "MCP key revoked");
                        }}
                      >
                        Revoke
                      </Button>
                    </>
                  )}
                </div>
                <p className="text-muted-foreground">
                  Reads: {credential.scopeKind === "account-wide" ? "all current and future projects in this account" : credential.projects.map((p) => p.name).join(", ") || "no projects"}
                </p>
                {(data?.explicitScopesEnabled || credential.scopeKind === "account-wide" || credential.scopeKind === "project-list") && (
                  <p className="text-muted-foreground">
                    Scope: {credential.scopeKind === "account-wide" ? "Account-wide (not a human session)"
                      : credential.scopeKind === "project-list" ? "Project-list (generic endpoints denied)"
                      : "Legacy compatibility (generic endpoints are not project-scoped)"}
                  </p>
                )}
                <p className="text-muted-foreground">
                  Capabilities: {(credential.capabilities ?? ["read"]).join(", ")}
                </p>
                {credential.source === "account" && (
                  <div className="flex flex-wrap gap-1" aria-label={`Capabilities for ${agentLabel(credential.agent)}`}>
                    {CAPABILITIES.map((cap) => {
                      const on = (credential.capabilities ?? ["read"]).includes(cap.key);
                      return (
                        <Button key={cap.key} size="sm" variant={on ? "default" : "outline"}
                          aria-pressed={on}
                          onClick={() => {
                            const next = new Set(credential.capabilities ?? ["read"]);
                            if (on) next.delete(cap.key); else next.add(cap.key);
                            if (next.size === 0) { toast.error("Keep at least one capability, or revoke the key."); return; }
                            void act(() => call(`/api/account/mcp-credentials/${credential.id}`, "PATCH", { capabilities: [...next] }),
                              `${cap.label} ${on ? "removed from" : "granted to"} ${agentLabel(credential.agent)}`);
                          }}>
                          {cap.label}: {on ? "on" : "off"}
                        </Button>
                      );
                    })}
                  </div>
                )}
                <p className="text-muted-foreground">
                  {credential.source === "operator" && credential.superseded
                    ? "Already converted. Copy the all-access key from this agent's entry in the list, update its credential store, then ask the operator to remove this old grant."
                    : credential.source === "operator"
                    ? "Operator grant (Worker secret). It was stored as a hash only, so the existing key cannot be copied or edited — convert it above into a copyable all-access key, update the agent's credential store, then ask the operator to remove the old grant."
                    : [
                        day(credential.createdAt) && `created ${day(credential.createdAt)}`,
                        credential.createdBy && `by ${credential.createdBy}`,
                        credential.lastUsedAt ? `last used ${day(credential.lastUsedAt)}` : "never used",
                        credential.expiresAt && `expires ${day(credential.expiresAt)}`,
                        !credential.copyable && "hash-only — rotate once to make it copyable",
                      ].filter(Boolean).join(" · ")}
                </p>
                {editing === credential.id && (
                  <div className="space-y-2 rounded-md border border-border p-3">
                    <p className="font-medium">Edit key — label, expiry and projects ({editSelected.size} selected)</p>
                    {data?.explicitScopesEnabled && (
                      <div className="space-y-1">
                        <Label htmlFor={`mcp-edit-scope-${credential.id}`}>Classify credential scope</Label>
                        <select id={`mcp-edit-scope-${credential.id}`} value={editScope}
                          onChange={(e) => setEditScope(e.target.value as ScopeKind)} className={SCOPE_SELECT}>
                          {(!credential.scopeKind || credential.scopeKind === "legacy-unclassified") &&
                            <option value="legacy-unclassified">Keep legacy compatibility</option>}
                          <option value="project-list">Explicit project list (fixed read tools only)</option>
                          <option value="account-wide">Entire account, including future projects</option>
                        </select>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Label htmlFor={`mcp-edit-label-${credential.id}`} className="sr-only">Label</Label>
                      <Input id={`mcp-edit-label-${credential.id}`} value={editLabel} maxLength={80}
                        placeholder="Label (empty clears)" className="min-w-40 flex-1"
                        onChange={(event) => setEditLabel(event.target.value)} />
                      <select aria-label="Key expiry" value={editExpiry} onChange={(event) => setEditExpiry(event.target.value)}
                        className="h-9 rounded-md border border-input bg-background px-2 text-sm">
                        <option value="keep">Keep expiry</option>
                        <option value="">No expiry</option>
                        <option value="30">Expires in 30 days</option>
                        <option value="90">Expires in 90 days</option>
                        <option value="365">Expires in 1 year</option>
                      </select>
                      <Button type="button" size="sm" variant="ghost"
                        onClick={() => setEditSelected(new Set((data?.projects ?? []).map((p) => p.id)))}>
                        Select all projects
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setEditSelected(new Set())}>
                        Clear
                      </Button>
                    </div>
                    {editScope !== "account-wide" && <ul className="grid max-h-56 gap-1 overflow-y-auto pr-1 sm:grid-cols-2">
                      {(data?.projects ?? []).map((project) => (
                        <li key={project.id}>
                          <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 hover:bg-muted/50">
                            <input
                              type="checkbox"
                              checked={editSelected.has(project.id)}
                              onChange={() => toggle(editSelected, project.id, setEditSelected)}
                            />
                            <span className="min-w-0 truncate">{project.name}</span>
                          </label>
                        </li>
                      ))}
                    </ul>}
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={() => {
                          if (editScope !== "account-wide" && editSelected.size === 0) {
                            toast.error("Pick at least one project, or revoke the key instead.");
                            return;
                          }
                          void act(async () => {
                            await call(`/api/account/mcp-credentials/${credential.id}`, "PATCH", {
                              ...(editScope === "account-wide" ? {} : { projectIds: [...editSelected] }),
                              ...(data?.explicitScopesEnabled && editScope !== "legacy-unclassified" ? { scopeKind: editScope } : {}),
                              label: editLabel.trim(),
                              ...(editExpiry === "keep" ? {} : { expiresInDays: editExpiry === "" ? null : Number(editExpiry) }),
                            });
                            setEditing(null);
                          }, "Key updated — same key, no rotation needed");
                        }}
                      >
                        Save key
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </SettingsSection>

        <SettingsSection
          title="Agent board tokens (REST API)"
          description="Full-workflow REST tokens for agents that do not use MCP. Issue, copy an existing token again, or revoke — same copy-any-time behaviour."
        >
          <div className="flex flex-wrap gap-2">
            <select aria-label="Board token agent" value={boardAgent} onChange={(event) => setBoardAgent(event.target.value)}
              className="h-9 min-w-48 flex-1 rounded-md border border-input bg-background px-2 text-sm">
              {(data?.agents ?? []).map((key) => (<option key={key} value={key}>{agentLabel(key)}</option>))}
            </select>
            <Button onClick={() => void act(async () => {
              const issued = await call<{ agent: string; token: string }>("/api/account/tokens", "POST", { agent: boardAgent });
              setRevealed(issued);
              await copyText(issued.token, `Board token for ${agentLabel(issued.agent)} issued and copied`);
            })}>Issue board token & copy</Button>
          </div>
          <ul className="divide-y divide-border">
            {boardTokens.map((token) => (
              <li key={token.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="min-w-40 flex-1 font-medium">{agentLabel(token.agent)}{token.label ? <span className="font-normal text-muted-foreground"> · {token.label}</span> : null}</span>
                <span className="text-muted-foreground">{token.lastUsedAt ? `last used ${day(token.lastUsedAt)}` : "never used"}</span>
                {token.copyable && (
                  <Button size="sm" onClick={() => void act(async () => {
                    const revealedToken = await call<{ agent: string; token: string }>(`/api/account/tokens/${token.id}/reveal`, "POST");
                    setRevealed(revealedToken);
                    await copyText(revealedToken.token, `Board token for ${agentLabel(revealedToken.agent)} copied`);
                  })}>Copy token</Button>
                )}
                <Button size="sm" variant="ghost" onClick={async () => {
                  const confirmed = await requestConfirm({
                    title: "Revoke board token?",
                    description: `Revoke the board token for ${agentLabel(token.agent)}?`,
                    confirmLabel: "Revoke token",
                    destructive: true,
                  });
                  if (!confirmed) return;
                  void act(() => call(`/api/account/tokens/${token.id}`, "DELETE"), "Board token revoked");
                }}>Revoke</Button>
              </li>
            ))}
            {boardTokens.length === 0 && <li className="py-2 text-sm text-muted-foreground">No board tokens yet.</li>}
          </ul>
        </SettingsSection>
      </div>
    </Page>
  );
}
