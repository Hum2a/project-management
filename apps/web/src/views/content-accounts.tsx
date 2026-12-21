import { ArrowLeft, LockKeyhole, Plus, ShieldCheck } from "@/components/animate-ui";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { CONTENT_PLATFORMS } from "@pm/core";
import { Page } from "@/components/page";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import { splitList, TYPE_OPTIONS, type PlatformAccount, type PlatformAccounts, type SystemRule } from "@/lib/content";

const SELECT = "h-11 rounded-md border border-input bg-background px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";
const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";

function SystemRuleCard({ rule }: { rule: SystemRule }) {
  return (
    <div data-motion-card className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-sm transition-all hover:shadow-sm">
      <p className="flex items-center gap-1.5 font-medium"><LockKeyhole className="size-4" /> {rule.actors.join(", ")} can never post to {rule.platform} @{rule.handle}</p>
      <p className="mt-1 text-muted-foreground">{rule.reason}</p>
      <p className="mt-1 text-xs text-muted-foreground">Covers {rule.types.join(", ")}{rule.seriesMatch ? ` and any series containing "${rule.seriesMatch}"` : ""}. Decided by {rule.decidedBy} on {rule.decidedOn}. Built into the system: it cannot be edited or switched off here.</p>
    </div>
  );
}

function rulesBody(form: FormData) {
  const num = (key: string) => {
    const raw = String(form.get(key) ?? "").trim();
    return raw === "" ? null : Number(raw);
  };
  return {
    allowedTypes: form.getAll("allowedTypes").map(String),
    blockedActors: splitList(String(form.get("blockedActors") ?? "")),
    allowedActors: splitList(String(form.get("allowedActors") ?? "")),
    maxPostsPerDay: num("maxPostsPerDay"),
    minMinutesBetweenPosts: num("minMinutesBetweenPosts"),
    aiDisclosureRequired: form.get("aiDisclosureRequired") === "on",
    notes: String(form.get("notes") ?? "").trim() || null,
  };
}

function RulesFields({ account }: { account?: PlatformAccount }) {
  const rules = account?.rules;
  return (
    <>
      <fieldset className="grid gap-1 text-sm sm:col-span-2">
        <legend>Only these types may go here (leave all unticked for any type)</legend>
        <div className="flex flex-wrap gap-2">
          {TYPE_OPTIONS.map((type) => (
            <label key={type.value} className="flex min-h-11 items-center gap-2 rounded-md border px-3 transition-colors hover:bg-muted sm:min-h-9">
              <input type="checkbox" name="allowedTypes" value={type.value} defaultChecked={rules?.allowedTypes.includes(type.value)} /> {type.label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="grid gap-1 text-sm">Never let these agents post (comma separated)
        <Input name="blockedActors" defaultValue={rules?.blockedActors.join(", ") ?? ""} className="h-11 sm:h-9" />
      </label>
      <label className="grid gap-1 text-sm">Only these agents may post (blank for anyone)
        <Input name="allowedActors" defaultValue={rules?.allowedActors.join(", ") ?? ""} className="h-11 sm:h-9" />
      </label>
      <label className="grid gap-1 text-sm">Most posts a day
        <Input name="maxPostsPerDay" inputMode="numeric" defaultValue={rules?.maxPostsPerDay ?? ""} className="h-11 sm:h-9" />
      </label>
      <label className="grid gap-1 text-sm">Minutes between posts
        <Input name="minMinutesBetweenPosts" inputMode="numeric" defaultValue={rules?.minMinutesBetweenPosts ?? ""} className="h-11 sm:h-9" />
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9">
        <input type="checkbox" name="aiDisclosureRequired" defaultChecked={rules?.aiDisclosureRequired} /> AI content must be labelled here
      </label>
      <label className="grid gap-1 text-sm">Notes
        <Input name="notes" defaultValue={rules?.notes ?? ""} className="h-11 sm:h-9" />
      </label>
    </>
  );
}

function AccountCard({ account, onSaved }: { account: PlatformAccount; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api(`/api/content/platform-accounts/${account.key}`, { method: "PATCH", headers: agentOrAdminHeaders(), body: JSON.stringify({
        label: String(form.get("label") ?? "").trim() || null, owner: String(form.get("owner") ?? "").trim() || null,
        purpose: String(form.get("purpose") ?? "").trim() || null, credentialRef: String(form.get("credentialRef") ?? "").trim() || null,
        rules: rulesBody(form),
      }) });
      toast.success("Account saved");
      setEditing(false);
      onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save");
    } finally { setBusy(false); }
  }
  return (
    <div data-motion-card className="rounded-xl border bg-card p-3 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{account.platform} @{account.handle}</h3>
        {account.label ? <span className="text-sm text-muted-foreground">{account.label}</span> : null}
        <Badge variant="secondary">{account.connection === "unknown" ? "connection not checked" : account.connection.replace(/-/g, " ")}</Badge>
        <Button size="sm" variant="outline" className={`ml-auto ${PRESS}`} aria-expanded={editing} onClick={() => setEditing((v) => !v)}>{editing ? "Close" : "Edit rules"}</Button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {account.owner ? `Owner ${account.owner}. ` : ""}{account.purpose ?? ""}
        {account.credentialRef ? ` Uses the secret named ${account.credentialRef} (the value is never shown).` : " No credential set: posting here is manual."}
      </p>
      {account.systemRules.length ? <div className="mt-2 space-y-2">{account.systemRules.map((rule) => <SystemRuleCard key={rule.id} rule={rule} />)}</div> : null}
      {editing ? (
        <form onSubmit={(e) => void save(e)} className="mt-3 grid gap-3 transition-all sm:grid-cols-2">
          <label className="grid gap-1 text-sm">Label<Input name="label" defaultValue={account.label ?? ""} className="h-11 sm:h-9" /></label>
          <label className="grid gap-1 text-sm">Owner<Input name="owner" defaultValue={account.owner ?? ""} className="h-11 sm:h-9" /></label>
          <label className="grid gap-1 text-sm sm:col-span-2">What it is for<Input name="purpose" defaultValue={account.purpose ?? ""} className="h-11 sm:h-9" /></label>
          <label className="grid gap-1 text-sm sm:col-span-2">Secret name (not the secret itself, e.g. INSTAGRAM_BOUNCE_TOKEN)
            <Input name="credentialRef" defaultValue={account.credentialRef ?? ""} autoComplete="off" className="h-11 sm:h-9" />
          </label>
          <RulesFields account={account} />
          <div className="sm:col-span-2"><Button type="submit" disabled={busy} className={PRESS}>{busy ? "Saving…" : "Save"}</Button></div>
        </form>
      ) : null}
    </div>
  );
}

export function ContentAccountsPage() {
  const query = useApi<PlatformAccounts>("/api/content/platform-accounts");
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    setBusy(true);
    try {
      await api("/api/content/platform-accounts", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({
        platform: String(form.get("platform")), handle: String(form.get("handle") ?? "").trim(),
        label: String(form.get("label") ?? "").trim() || null, owner: String(form.get("owner") ?? "").trim() || null,
        purpose: String(form.get("purpose") ?? "").trim() || null, rules: rulesBody(form),
      }) });
      toast.success("Account added");
      target.reset();
      setNonce((n) => n + 1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add it");
    } finally { setBusy(false); }
  }
  if (query.loading && !query.data) return <PageSkeleton />;
  if (!query.data) return <Page title="Platform accounts"><ErrorState message={query.error ?? "No data"} /></Page>;
  const { accounts, systemRules } = query.data;
  return (
    <Page title="Platform accounts" description="Where content can go, who may post there, and the rules that always apply."
      actions={<Button asChild variant="outline" className={PRESS}><Link to="/content"><ArrowLeft className="size-4" /> Content</Link></Button>}>
      <Card collapseKey="content-system-rules">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4" /> Rules that always apply</CardTitle>
          <CardDescription>Built into the system. Any attempt that hits one is stopped and recorded.</CardDescription>
        </CardHeader>
        <CardContent className="bits-stagger space-y-2">{systemRules.map((rule) => <SystemRuleCard key={rule.id} rule={rule} />)}</CardContent>
      </Card>

      <div className="mt-4 space-y-2" key={nonce}>
        {accounts.length === 0 ? <EmptyState title="No platform accounts yet" description="Add the first one below. Nothing posts anywhere from here until approvals and publishing exist." /> : null}
        <div className="bits-stagger space-y-2">{accounts.map((account) => <AccountCard key={`${account.key}-${account.updatedAt}`} account={account} onSaved={() => setNonce((n) => n + 1)} />)}</div>
      </div>

      <Card className="mt-4" collapseKey="content-account-new">
        <CardHeader><CardTitle>Add a platform account</CardTitle><CardDescription>Platform and handle cannot change later. Credentials are added as a secret name only.</CardDescription></CardHeader>
        <CardContent>
          <form onSubmit={(e) => void create(e)} className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">Platform
              <select name="platform" aria-label="Platform" className={SELECT}>{CONTENT_PLATFORMS.map((p) => <option key={p} value={p}>{p}</option>)}</select>
            </label>
            <label className="grid gap-1 text-sm">Handle<Input name="handle" required placeholder="bounceyballer" className="h-11 sm:h-9" /></label>
            <label className="grid gap-1 text-sm">Label<Input name="label" className="h-11 sm:h-9" /></label>
            <label className="grid gap-1 text-sm">Owner<Input name="owner" placeholder="humza" className="h-11 sm:h-9" /></label>
            <label className="grid gap-1 text-sm sm:col-span-2">What it is for<Input name="purpose" className="h-11 sm:h-9" /></label>
            <RulesFields />
            <div className="sm:col-span-2"><Button type="submit" disabled={busy} className={PRESS}><Plus className="size-4" /> {busy ? "Adding…" : "Add account"}</Button></div>
          </form>
        </CardContent>
      </Card>
    </Page>
  );
}
