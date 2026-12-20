import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { CollapsibleSection } from "@/components/collapsible-section";
import { Page } from "@/components/page";
import { SettingsNav } from "@/components/settings-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { agentLabel } from "@/lib/agents";
import { useSession } from "@/lib/session";

interface Member {
  id: string;
  email: string;
  name: string;
  role: "owner" | "admin" | "member";
}
interface Invitation {
  id: string;
  email: string;
  role?: string;
  expiresAt: string;
  acceptedAt?: string | null;
  revokedAt?: string | null;
  suspended?: boolean;
}
interface Token {
  id: string;
  agent: string;
  label?: string | null;
  createdAt: string;
  expiresAt?: string | null;
  lastUsedAt?: string | null;
  createdBy?: string | null;
  copyable?: boolean;
}
interface AuditEntry { id: string; actor: string | null; action: string; target: string | null; createdAt: string }
interface Connection { provider: "linear" | "github"; label: string | null; lastSyncAt: string | null; lastError: string | null }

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

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <CollapsibleSection
      title={title}
      collapseKey={`account:${title}`}
      className="rounded-xl border border-border bg-card p-4"
      contentClassName="space-y-3"
      header={
        <header className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </header>
      }
    >
      {children}
    </CollapsibleSection>
  );
}

const day = (value: string) => new Date(value).toLocaleDateString();

export function AccountSettingsPage() {
  const { session, reload } = useSession();
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [tokens, setTokens] = useState<Token[]>([]);
  const [agents, setAgents] = useState<string[]>([]);
  const [siteInvites, setSiteInvites] = useState<Invitation[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [newToken, setNewToken] = useState<{ agent: string; token: string } | null>(null);
  const [encryptionConfigured, setEncryptionConfigured] = useState(false);

  const signedIn = session.status === "signed-in" ? session : null;
  const role = signedIn?.account.role;
  const admin = role === "owner" || role === "admin";
  const owner = role === "owner";

  const load = useCallback(async () => {
    if (!signedIn) return;
    const account = await call<{ members: Member[]; invitations: Invitation[] }>("/api/account");
    setMembers(account.members);
    setInvitations(account.invitations);
    if (admin) {
      const issued = await call<{ tokens: Token[]; agents: string[]; encryptionConfigured?: boolean }>("/api/account/tokens");
      setTokens(issued.tokens);
      setAgents(issued.agents);
      setEncryptionConfigured(issued.encryptionConfigured === true);
      setAudit((await call<{ entries: AuditEntry[] }>("/api/account/audit")).entries);
      setConnections((await call<{ connections: Connection[] }>("/api/account/connections")).connections);
    }
    if (signedIn.siteAdmin) setSiteInvites((await call<{ invitations: Invitation[] }>("/api/site/invitations")).invitations);
  }, [signedIn, admin]);

  useEffect(() => {
    load().catch((error: Error) => toast.error(error.message));
  }, [load]);

  if (!signedIn) {
    return (
      <Page title="Account settings" description="Sign-in is not switched on for this site.">
        <p className="text-sm text-muted-foreground">Accounts appear here once the site owner turns on sign-in.</p>
      </Page>
    );
  }

  const act = (work: () => Promise<unknown>, done?: string) =>
    work()
      .then(() => {
        if (done) toast.success(done);
        return load();
      })
      .catch((error: Error) => toast.error(error.message));

  const formValue = (event: FormEvent<HTMLFormElement>, name: string) =>
    String(new FormData(event.currentTarget).get(name) ?? "").trim();

  return (
    <Page title="Account settings" description={`${signedIn.account.name} · signed in as ${signedIn.user.email}`}>
      <SettingsNav />
      <div className="grid max-w-3xl gap-4">
        {role === "owner" && (
          <Section title="Account name">
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const name = formValue(event, "name");
                void act(() => call("/api/account", "PATCH", { name }).then(reload), "Renamed");
              }}
            >
              <Label htmlFor="account-name" className="sr-only">Account name</Label>
              <Input id="account-name" name="name" defaultValue={signedIn.account.name} maxLength={100} required />
              <Button type="submit">Save</Button>
            </form>
          </Section>
        )}

        <Section title="Members" description="Everyone here sees every project and ticket in this account.">
          <ul className="divide-y divide-border">
            {members.map((member) => (
              <li key={member.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{member.email}</span>
                <span className="capitalize text-muted-foreground">{member.role}</span>
                {role === "owner" && member.role !== "owner" && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void act(() =>
                          call(`/api/account/members/${member.id}`, "PATCH", { role: member.role === "admin" ? "member" : "admin" }),
                        )
                      }
                    >
                      Make {member.role === "admin" ? "member" : "admin"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void act(() => call(`/api/account/members/${member.id}`, "DELETE"), "Removed")}>
                      Remove
                    </Button>
                  </>
                )}
                {member.id === signedIn.user.id && role !== "owner" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void act(() => call(`/api/account/members/${member.id}`, "DELETE").then(reload), "You left the account")}
                  >
                    Leave
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Section>

        {admin && (
          <Section title="Invite to this account" description="They sign in with this exact email address and join this account.">
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const email = formValue(event, "email");
                const inviteRole = formValue(event, "role") || "member";
                const form = event.currentTarget;
                void act(async () => {
                  const result = await call<{ emailed: boolean }>("/api/account/invitations", "POST", { email, role: inviteRole });
                  form.reset();
                  toast.success(result.emailed ? `Invitation emailed to ${email}` : `Invited ${email}. Tell them to sign in at /login.`);
                });
              }}
            >
              <Label htmlFor="invite-email" className="sr-only">Email</Label>
              <Input id="invite-email" name="email" type="email" placeholder="friend@example.com" required className="min-w-56 flex-1" />
              <select name="role" aria-label="Role" className="h-9 rounded-md border border-input bg-background px-2 text-sm" defaultValue="member">
                <option value="member">Member</option>
                {role === "owner" && <option value="admin">Admin</option>}
              </select>
              <Button type="submit">Invite</Button>
            </form>
            {invitations.length > 0 && (
              <ul className="divide-y divide-border text-sm">
                {invitations.map((invite) => (
                  <li key={invite.id} className="flex items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 truncate">{invite.email}</span>
                    <span className="text-muted-foreground">expires {day(invite.expiresAt)}</span>
                    <Button size="sm" variant="ghost" onClick={() => void act(() => call(`/api/account/invitations/${invite.id}`, "DELETE"), "Revoked")}>
                      Revoke
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}

        {admin && (
          <Section
            title="Agent tokens"
            description="Mint a token for any registered agent, including Tepig (Hermes). Tokens work only in this account. The owner can copy a token later when it was stored encrypted."
          >
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const agent = formValue(event, "agent");
                const days = formValue(event, "expiresInDays");
                const label = formValue(event, "label");
                const form = event.currentTarget;
                void act(async () => {
                  const issued = await call<{ agent: string; token: string }>("/api/account/tokens", "POST", {
                    agent,
                    ...(label ? { label } : {}),
                    ...(days ? { expiresInDays: Number(days) } : {}),
                  });
                  setNewToken(issued);
                  form.reset();
                  try {
                    await navigator.clipboard.writeText(issued.token);
                    toast.success(`Token minted for ${agentLabel(issued.agent)} and copied`);
                  } catch {
                    toast.success(`Token minted for ${agentLabel(issued.agent)}`);
                  }
                });
              }}
            >
              <select name="agent" aria-label="Agent" className="h-9 min-w-48 flex-1 rounded-md border border-input bg-background px-2 text-sm">
                {agents.map((agent) => (
                  <option key={agent} value={agent}>{agentLabel(agent)}</option>
                ))}
              </select>
              <Label htmlFor="token-label" className="sr-only">Optional label</Label>
              <Input id="token-label" name="label" placeholder="Optional label" maxLength={80} className="min-w-40 flex-1" />
              <select name="expiresInDays" aria-label="Token expiry" className="h-9 rounded-md border border-input bg-background px-2 text-sm" defaultValue="">
                <option value="">No expiry</option>
                <option value="30">Expires in 30 days</option>
                <option value="90">Expires in 90 days</option>
                <option value="365">Expires in 1 year</option>
              </select>
              <Button type="submit">Mint</Button>
            </form>
            {!encryptionConfigured && (
              <p className="text-sm text-muted-foreground">
                TOKEN_ENCRYPTION_KEY is not set on this deployment, so newly minted tokens cannot be copied later. Ask the site owner to add that Worker secret.
              </p>
            )}
            {newToken && (
              <div role="status" className="space-y-2 rounded-md border border-border bg-muted p-3 text-sm">
                <p>
                  Token for <strong>{agentLabel(newToken.agent)}</strong>
                  {owner && encryptionConfigured ? ". Copy it now, or copy it again from the list later." : ". Copy it now."}
                </p>
                <code className="block break-all font-mono text-xs">{newToken.token}</code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void navigator.clipboard.writeText(newToken.token).then(
                      () => toast.success("Token copied"),
                      () => toast.error("Copy failed — your browser blocked clipboard access."),
                    )
                  }
                >
                  Copy
                </Button>
              </div>
            )}
            {tokens.length > 0 && (
              <ul className="divide-y divide-border text-sm">
                {tokens.map((token) => (
                  <li key={token.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="min-w-32 flex-1">
                      {agentLabel(token.agent)}
                      {token.label ? <span className="text-muted-foreground"> · {token.label}</span> : null}
                    </span>
                    <span className="text-muted-foreground">created {day(token.createdAt)}{token.createdBy ? ` by ${token.createdBy}` : ""}{token.lastUsedAt ? ` · last used ${day(token.lastUsedAt)}` : " · never used"}{token.expiresAt ? ` · expires ${day(token.expiresAt)}` : ""}</span>
                    {owner && token.copyable && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void act(async () => {
                            const revealed = await call<{ token: string }>(`/api/account/tokens/${token.id}/reveal`, "POST");
                            await navigator.clipboard.writeText(revealed.token);
                          }, "Token copied")
                        }
                      >
                        Copy
                      </Button>
                    )}
                    {owner && !token.copyable && (
                      <>
                        <span className="text-muted-foreground">Hash-only — rotate once to copy</span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void act(async () => {
                              const rotated = await call<{ agent: string; token: string }>(`/api/account/tokens/${token.id}/rotate`, "POST");
                              setNewToken(rotated);
                              try {
                                await navigator.clipboard.writeText(rotated.token);
                              } catch {
                                // Clipboard can be blocked; the token is still shown below.
                              }
                            }, "Rotated — copy the new token")
                          }
                        >
                          Rotate & copy
                        </Button>
                      </>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => void act(() => call(`/api/account/tokens/${token.id}`, "DELETE"), "Revoked")}>
                      Revoke
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}

        {admin && audit.length > 0 && (
          <Section title="Account audit log" description="Invites, roles, tokens and other account administration. No secrets are recorded.">
            <ul className="divide-y divide-border text-sm">
              {audit.slice(0, 30).map((entry) => (
                <li key={entry.id} className="flex flex-wrap gap-2 py-2">
                  <span className="font-medium">{entry.action}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{entry.target ?? ""}</span>
                  <span className="text-muted-foreground">{entry.actor ?? ""} · {day(entry.createdAt)}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}


        {admin && (
          <Section title="Linear & GitHub connections" description="Connect this account's own sources. Keys are encrypted, write-only, and used only by scheduled sync for this account.">
            {connections.length > 0 && (
              <ul className="divide-y divide-border text-sm">
                {connections.map((connection) => (
                  <li key={connection.provider} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="font-medium capitalize">{connection.provider}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {connection.label ?? ""}{connection.lastSyncAt ? ` · synced ${day(connection.lastSyncAt)}` : " · not synced yet"}
                      {connection.lastError ? ` · ${connection.lastError}` : ""}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => void act(() => call(`/api/account/connections/${connection.provider}`, "DELETE"), "Connection removed")}>
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <form className="flex flex-wrap gap-2" onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const provider = formValue(event, "provider");
              const secret = formValue(event, "secret");
              const sources = formValue(event, "sources");
              void act(async () => {
                await call("/api/account/connections", "POST", { provider, secret, sources: sources || undefined });
                form.reset();
              }, "Connection saved");
            }}>
              <Label htmlFor="connection-provider" className="sr-only">Provider</Label>
              <select id="connection-provider" name="provider" className="rounded-md border border-border bg-background px-2 text-sm">
                <option value="linear">Linear</option>
                <option value="github">GitHub</option>
              </select>
              <Label htmlFor="connection-secret" className="sr-only">API key or token</Label>
              <Input id="connection-secret" name="secret" type="password" placeholder="API key / token" required className="min-w-48 flex-1" />
              <Label htmlFor="connection-sources" className="sr-only">GitHub sources (optional)</Label>
              <Input id="connection-sources" name="sources" placeholder="GitHub owners/repos (optional)" className="min-w-48 flex-1" />
              <Button type="submit">Save connection</Button>
            </form>
          </Section>
        )}

        <Section title="Your data" description="Export this account's data as JSON, or delete your person and any account only you own.">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void act(async () => {
              const data = await call<unknown>("/api/account/export");
              const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
              const link = document.createElement("a");
              link.href = url; link.download = "projects-account-export.json"; link.click();
              URL.revokeObjectURL(url);
            }, "Export downloaded")}>Export my data</Button>
          </div>
          <form className="flex flex-wrap gap-2" onSubmit={(event) => {
            event.preventDefault();
            const confirmEmail = formValue(event, "confirmEmail");
            void act(async () => {
              await call("/api/account", "DELETE", { confirmEmail });
              window.location.href = "/login";
            });
          }}>
            <Label htmlFor="delete-email" className="sr-only">Type your email to delete your account</Label>
            <Input id="delete-email" name="confirmEmail" type="email" placeholder="Type your email to delete" className="min-w-56 flex-1" required />
            <Button type="submit" variant="destructive">Delete my account</Button>
          </form>
        </Section>

        {signedIn.siteAdmin && (
          <Section title="Invite friends to Projects" description="A friend gets their own new, empty account. They never see yours.">
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const email = formValue(event, "email");
                const form = event.currentTarget;
                void act(async () => {
                  const result = await call<{ emailed: boolean }>("/api/site/invitations", "POST", { email });
                  form.reset();
                  toast.success(result.emailed ? `Invitation emailed to ${email}` : `Invited ${email}. Tell them to sign in at /login.`);
                });
              }}
            >
              <Label htmlFor="site-invite-email" className="sr-only">Friend's email</Label>
              <Input id="site-invite-email" name="email" type="email" placeholder="friend@example.com" required className="flex-1" />
              <Button type="submit">Invite friend</Button>
            </form>
            {siteInvites.length > 0 && (
              <ul className="divide-y divide-border text-sm">
                {siteInvites.map((invite) => (
                  <li key={invite.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 truncate">{invite.email}</span>
                    <span className="text-muted-foreground">
                      {invite.suspended ? "suspended" : invite.acceptedAt ? "joined" : invite.revokedAt ? "revoked" : `expires ${day(invite.expiresAt)}`}
                    </span>
                    {!invite.acceptedAt && !invite.revokedAt && (
                      <Button size="sm" variant="ghost" onClick={() => void act(() => call(`/api/site/invitations/${invite.id}`, "DELETE"), "Revoked")}>
                        Revoke
                      </Button>
                    )}
                    {invite.suspended ? (
                      <Button size="sm" variant="ghost" onClick={() => void act(() => call("/api/site/restore", "POST", { email: invite.email }), "Restored")}>
                        Restore
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => void act(() => call("/api/site/suspend", "POST", { email: invite.email }), "Suspended and signed out")}>
                        Suspend
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
      </div>
    </Page>
  );
}
