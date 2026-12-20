import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { SettingsNav, SettingsSection } from "@/components/settings-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { agentLabel } from "@/lib/agents";
import { useSession } from "@/lib/session";

interface ProjectRef { id: string; name: string }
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
}
interface Payload {
  enabled: boolean;
  endpoint: string;
  agents: string[];
  encryptionConfigured: boolean;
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
  const [data, setData] = useState<Payload | null>(null);
  const [agent, setAgent] = useState("muse");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [projectSearch, setProjectSearch] = useState("");
  const [revealed, setRevealed] = useState<{ agent: string; token: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editSelected, setEditSelected] = useState<Set<string>>(new Set());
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
    if (selected.size === 0) {
      toast.error("Pick at least one project this key can read.");
      return;
    }
    void act(async () => {
      const issued = await call<{ agent: string; token: string }>("/api/account/mcp-credentials", "POST", {
        agent,
        projectIds: [...selected],
        capabilities: [...capabilities],
        ...(label ? { label } : {}),
        ...(days ? { expiresInDays: Number(days) } : {}),
      });
      setRevealed(issued);
      setSelected(new Set());
      form.reset();
      await copyText(issued.token, `MCP key for ${agentLabel(issued.agent)} issued and copied`);
    });
  };

  const endpoint = `${window.location.origin}${data?.endpoint ?? "/api/mcp"}`;

  return (
    <Page
      title="MCP keys"
      description="Super-admin credentials for every agent: MCP keys with read / write / admin / super-admin capabilities covering every API endpoint, plus board tokens. Copy an existing key any time — no need to rotate just to see it again."
    >
      <SettingsNav />
      <div className="grid max-w-3xl gap-4">
        <SettingsSection
          title="Connect an agent"
          description="Point the agent's MCP client at this endpoint with its key as a securely stored bearer header. Tools: queue reads, projects_whoami, projects_list_endpoints and projects_call_endpoint for every API endpoint, gated by the key's capabilities."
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
          description="One key per agent installation. Capabilities default to everything; untick to restrict. Queue tools only see the projects you tick. Copy it again from the list below whenever you need it."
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
                  <span className="capitalize text-muted-foreground">{credential.status}</span>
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
                        }}
                      >
                        Projects
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          if (!window.confirm(`Rotate the MCP key for ${agentLabel(credential.agent)}? The old key stops working immediately.`)) return;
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
                        onClick={() => {
                          if (!window.confirm(`Revoke the MCP key for ${agentLabel(credential.agent)}? That agent loses MCP access.`)) return;
                          void act(() => call(`/api/account/mcp-credentials/${credential.id}`, "DELETE"), "MCP key revoked");
                        }}
                      >
                        Revoke
                      </Button>
                    </>
                  )}
                </div>
                <p className="text-muted-foreground">
                  Reads: {credential.projects.map((p) => p.name).join(", ") || "no projects"}
                </p>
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
                  {credential.source === "operator"
                    ? "Operator grant (Worker secret). It was stored as a hash only, so the existing key cannot be copied — issue a key above to replace it, then ask the operator to remove the old grant."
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
                    <p className="font-medium">Projects this key can read ({editSelected.size} selected)</p>
                    <ul className="grid max-h-56 gap-1 overflow-y-auto pr-1 sm:grid-cols-2">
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
                    </ul>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={() => {
                          if (editSelected.size === 0) {
                            toast.error("Pick at least one project, or revoke the key instead.");
                            return;
                          }
                          void act(async () => {
                            await call(`/api/account/mcp-credentials/${credential.id}`, "PATCH", { projectIds: [...editSelected] });
                            setEditing(null);
                          }, "Project scope updated — same key, no rotation needed");
                        }}
                      >
                        Save projects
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
                <Button size="sm" variant="ghost" onClick={() => {
                  if (!window.confirm(`Revoke the board token for ${agentLabel(token.agent)}?`)) return;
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
