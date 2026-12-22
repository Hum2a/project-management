import { Archive, ArrowLeft, ArrowRight, CircleAlert, Copy, Pause, Play, RotateCcw, ShieldCheck, TriangleAlert } from "@/components/animate-ui";
import { useCallback, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { BLOCKER_KINDS, IP_RISK_LEVELS, RIGHTS_ORIGINS, RIGHTS_STATUSES, missingRequiredFields } from "@pm/core";
import { Page } from "@/components/page";
import { ErrorState, PageSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StatusDot } from "@/components/ui-kit";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import { ContentApprovalsPanel } from "./content-approvals";
import { ContentPublishingPanel } from "./content-publishing";
import {
  STAGE_LABEL, VIA_LABEL, describeEvent, earlierStages, editBody, isGated, stageTone, typeDef,
  type ContentDetail, type ContentItem, type PlatformAccounts, type PublishCheck,
} from "@/lib/content";
import { formatWhenTime } from "@/lib/format";

const SELECT = "h-11 rounded-md border border-input bg-background px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";
const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";
type Panel = null | "back" | "block" | "hold" | "reject" | "cancel";

function Field({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={`grid gap-1 text-sm ${wide ? "sm:col-span-2" : ""}`}>{label}{children}</label>;
}

function ReasonForm({ title, needsKind, stages, onSubmit, onClose, busy }: {
  title: string; needsKind?: boolean; stages?: string[]; busy: boolean;
  onSubmit: (values: { to?: string; reason: string; kind?: string }) => void; onClose: () => void;
}) {
  return (
    <form data-motion-card className="mt-3 grid gap-2 rounded-xl border bg-muted/40 p-3 transition-all sm:grid-cols-[auto_1fr_auto]"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        onSubmit({ to: form.get("to") ? String(form.get("to")) : undefined, reason: String(form.get("reason") ?? ""), kind: form.get("kind") ? String(form.get("kind")) : undefined });
      }}>
      <p className="text-sm font-medium sm:col-span-3">{title}</p>
      {stages ? (
        <select name="to" aria-label="Send back to" className={SELECT}>{stages.map((s) => <option key={s} value={s}>{STAGE_LABEL(s)}</option>)}</select>
      ) : needsKind ? (
        <select name="kind" aria-label="What is blocking it" className={SELECT}>{BLOCKER_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select>
      ) : <span className="hidden sm:block" />}
      <Input name="reason" required aria-label="Reason" placeholder={needsKind ? "What exactly is it waiting on?" : "Why?"} className="h-11 sm:h-9" />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy} className={PRESS}>Save</Button>
        <Button type="button" variant="ghost" className={PRESS} onClick={onClose}>Close</Button>
      </div>
    </form>
  );
}

function EditForm({ item, busy, onSave }: { item: ContentItem; busy: boolean; onSave: (form: Record<string, string>) => void }) {
  const def = typeDef(item.type);
  const fields = [...(def?.requiredFields ?? []).map((f) => ({ ...f, required: true })), ...(def?.optionalFields ?? []).map((f) => ({ ...f, required: false }))];
  const metaValue = (key: string) => {
    const value = item.metadata[key];
    return Array.isArray(value) ? value.join(", ") : value == null ? "" : String(value);
  };
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form: Record<string, string> = {};
    new FormData(event.currentTarget).forEach((value, key) => { form[key] = String(value); });
    onSave(form);
  }
  return (
    <form key={item.version} onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <Field label="Title" wide><Input name="title" defaultValue={item.title} required maxLength={200} className="h-11 sm:h-9" /></Field>
      <Field label="Brief" wide><Textarea name="summary" defaultValue={item.summary ?? ""} rows={3} maxLength={4000} /></Field>
      <Field label="Owner (agent key)"><Input name="owner" defaultValue={item.owner ?? ""} className="h-11 sm:h-9" /></Field>
      <Field label="Also working on it (comma separated)"><Input name="assignees" defaultValue={item.assignees.join(", ")} className="h-11 sm:h-9" /></Field>
      <Field label="Series"><Input name="series" defaultValue={item.series ?? ""} className="h-11 sm:h-9" /></Field>
      <Field label="Characters (comma separated)"><Input name="characters" defaultValue={item.characters.join(", ")} className="h-11 sm:h-9" /></Field>
      <Field label="Tags (comma separated)"><Input name="tags" defaultValue={item.tags.join(", ")} className="h-11 sm:h-9" /></Field>
      <Field label="Franchises it draws on (comma separated)"><Input name="franchises" defaultValue={item.franchises.join(", ")} className="h-11 sm:h-9" /></Field>
      {fields.map((field) => (
        <Field key={field.key} label={`${field.label}${field.required ? " (needed before approval)" : ""}`}>
          <Input name={`meta.${field.key}`} defaultValue={metaValue(field.key)} inputMode={field.kind === "number" ? "decimal" : undefined}
            type={field.kind === "url" ? "url" : "text"} className="h-11 sm:h-9" />
        </Field>
      ))}
      <fieldset className="grid gap-3 rounded-xl border p-3 sm:col-span-2 sm:grid-cols-3">
        <legend className="px-1 text-sm font-medium">Rights and IP</legend>
        <Field label="Where it comes from">
          <select name="rightsOrigin" defaultValue={item.rightsOrigin} className={SELECT}>{RIGHTS_ORIGINS.map((v) => <option key={v} value={v}>{v}</option>)}</select>
        </Field>
        <Field label="Rights check">
          <select name="rightsStatus" defaultValue={item.rightsStatus} className={SELECT}>{RIGHTS_STATUSES.map((v) => <option key={v} value={v}>{v}</option>)}</select>
        </Field>
        <Field label="IP risk">
          <select name="ipRisk" defaultValue={item.ipRisk} className={SELECT}>{IP_RISK_LEVELS.map((v) => <option key={v} value={v}>{v}</option>)}</select>
        </Field>
        <Field label="AI generated">
          <select name="aiGenerated" defaultValue={item.aiGenerated == null ? "unknown" : item.aiGenerated ? "yes" : "no"} className={SELECT}>
            <option value="unknown">Not known</option><option value="yes">Yes</option><option value="no">No</option>
          </select>
        </Field>
        <Field label="Licence notes" wide><Input name="licenceNotes" defaultValue={item.licenceNotes ?? ""} className="h-11 sm:h-9" /></Field>
      </fieldset>
      <div className="sm:col-span-2"><Button type="submit" disabled={busy} className={PRESS}>{busy ? "Saving…" : "Save changes"}</Button></div>
    </form>
  );
}

export function ContentItemPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const query = useApi<ContentDetail>(`/api/content/${encodeURIComponent(id)}`);
  const accounts = useApi<PlatformAccounts>("/api/content/platform-accounts");
  const [fresh, setFresh] = useState<ContentDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [checks, setChecks] = useState<Record<string, PublishCheck>>({});
  const [schedulable, setSchedulable] = useState(false);
  const onSchedulable = useCallback((ready: boolean) => setSchedulable(ready), []);
  const { requestConfirm, confirmDialog } = useConfirmDialog();
  const detail = fresh && fresh.item.id === query.data?.item.id && fresh.item.version >= (query.data?.item.version ?? 0) ? fresh : query.data;

  async function run<T>(label: string, call: () => Promise<T>, after?: (result: T) => void) {
    setBusy(true);
    try {
      const result = await call();
      if (result && typeof result === "object" && "item" in (result as object) && "events" in (result as object)) setFresh(result as unknown as ContentDetail);
      toast.success(label);
      setPanel(null);
      after?.(result);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That did not work");
    } finally { setBusy(false); }
  }

  if (query.loading && !detail) return <PageSkeleton />;
  if (!detail) return <Page title="Content"><ErrorState message={query.error ?? "Not found"} /></Page>;
  const { item } = detail;
  const def = typeDef(item.type);
  const missing = def ? missingRequiredFields(def, item.metadata) : [];
  const back = earlierStages(item);
  const stuck = item.stage === "blocked" || item.stage === "on_hold";
  const stopped = item.stage === "rejected" || item.stage === "cancelled";
  const next = item.nextStage;
  // Scheduling opens once every platform is approved for this version (PRJ-1840); publishing is always by hand.
  const gated = isGated(next) && !(next === "scheduled" && schedulable);
  const archived = Boolean(item.archivedAt);
  const stage = (to: string, extra: Record<string, unknown> = {}) =>
    run<ContentDetail>(`Moved to ${STAGE_LABEL(to)}`, () => api<ContentDetail>(`/api/content/${item.id}/stage`, { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ to, expectedVersion: item.version, ...extra }) }));
  const targetKeys = new Set(detail.targets.map((t) => t.platformAccount));
  // Humza's standing rule (PRJ-1849): animation generation costs money, so a person confirms it first. One tap confirms and starts.
  const needsGeneration = item.type === "animation" && next === "production";
  const approveGeneration = () =>
    run<ContentDetail>("Generation approved and started", async () => {
      await api(`/api/content/${item.id}/generation-approval`, { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({}) });
      return api<ContentDetail>(`/api/content/${item.id}/stage`, { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ to: "production", expectedVersion: item.version }) });
    });

  return (
    <Page title={item.title} description={`${item.id} · ${item.typeLabel} · version ${item.version}`}
      actions={<Button asChild variant="outline" className={PRESS}><Link to="/content"><ArrowLeft className="size-4" /> All content</Link></Button>}>
      {confirmDialog}
      {/* Sticky action bar: the next move is always in reach, on phones too. */}
      <div className="sticky top-0 z-20 -mx-1 mb-4 rounded-xl border bg-background/95 p-2 shadow-sm backdrop-blur transition-all supports-[backdrop-filter]:bg-background/80">
        <div className="flex flex-wrap items-center gap-2">
          <StatusDot tone={stageTone(item.stage)} pulse={item.stage === "blocked"} />
          <Badge className="transition-all">{STAGE_LABEL(item.stage)}</Badge>
          {archived ? <Badge variant="secondary">Archived</Badge> : null}
          <div className="ml-auto flex flex-wrap gap-2">
            {!archived && next && !stuck && !stopped ? (
              <Button disabled={busy || gated || (next === "approval" && missing.length > 0)} className={PRESS} onClick={() => void (needsGeneration ? approveGeneration() : stage(next))}
                title={gated ? (next === "scheduled" ? "Every platform needs an approval for this version first" : "Recorded by publishing each platform by hand") : next === "approval" && missing.length ? "Fill in the needed fields first" : undefined}>
                {gated ? (next === "scheduled" ? "Scheduled needs approval" : `${STAGE_LABEL(next)} happens by publishing`) : needsGeneration ? "Approve generation and start" : `Move to ${STAGE_LABEL(next)}`} <ArrowRight className="size-4" />
              </Button>
            ) : null}
            {!archived && stuck && item.resumeStage ? (
              <Button disabled={busy} className={PRESS} onClick={() => void stage(item.resumeStage!)}><Play className="size-4" /> Resume at {STAGE_LABEL(item.resumeStage)}</Button>
            ) : null}
            {!archived && !stopped && back.length ? <Button variant="outline" disabled={busy} className={PRESS} onClick={() => setPanel(panel === "back" ? null : "back")}><RotateCcw className="size-4" /> Send back</Button> : null}
            {!archived && !stopped && item.stage !== "blocked" ? <Button variant="outline" disabled={busy} className={PRESS} onClick={() => setPanel(panel === "block" ? null : "block")}><CircleAlert className="size-4" /> Blocked</Button> : null}
            {!archived && !stopped && item.stage !== "on_hold" ? <Button variant="outline" disabled={busy} className={PRESS} onClick={() => setPanel(panel === "hold" ? null : "hold")}><Pause className="size-4" /> Hold</Button> : null}
            {!archived && !stopped ? <Button variant="outline" disabled={busy} className={PRESS} onClick={() => setPanel(panel === "reject" ? null : "reject")}>Reject</Button> : null}
            <Button variant="outline" disabled={busy} className={PRESS}
              onClick={() => void run<ContentDetail>("Duplicated", () => api<ContentDetail>(`/api/content/${item.id}/duplicate`, { method: "POST", headers: agentOrAdminHeaders(), body: "{}" }), (copy) => navigate(`/content/${copy.item.id}`))}>
              <Copy className="size-4" /> Duplicate
            </Button>
            <Button variant="outline" disabled={busy} className={PRESS} onClick={async () => {
              if (!archived && !(await requestConfirm({ title: `Archive ${item.id}?`, description: "It leaves the board and lists. Its history stays, and you can restore it any time.", confirmLabel: "Archive" }))) return;
              if (archived) void run<ContentDetail>("Restored", () => api<ContentDetail>(`/api/content/${item.id}/restore`, { method: "POST", headers: agentOrAdminHeaders(), body: "{}" }));
              else void run<ContentDetail>("Archived", () => api<ContentDetail>(`/api/content/${item.id}/archive`, { method: "POST", headers: agentOrAdminHeaders(), body: "{}" }));
            }}>
              <Archive className="size-4" /> {archived ? "Restore" : "Archive"}
            </Button>
          </div>
        </div>
        {panel === "back" ? <ReasonForm title="Send it back. Say what needs another pass." stages={back} busy={busy} onClose={() => setPanel(null)} onSubmit={(v) => void stage(v.to ?? back[0]!, { reason: v.reason })} /> : null}
        {panel === "block" ? <ReasonForm title="What is it waiting on?" needsKind busy={busy} onClose={() => setPanel(null)} onSubmit={(v) => void stage("blocked", { blocker: { kind: v.kind, note: v.reason } })} /> : null}
        {panel === "hold" ? <ReasonForm title="Put it on hold." busy={busy} onClose={() => setPanel(null)} onSubmit={(v) => void stage("on_hold", { reason: v.reason })} /> : null}
        {panel === "reject" ? <ReasonForm title="Reject it. Say why so the next attempt can learn from it." busy={busy} onClose={() => setPanel(null)} onSubmit={(v) => void stage("rejected", { reason: v.reason })} /> : null}
        {gated && !stuck ? <p className="mt-2 text-xs text-muted-foreground">{next === "scheduled" ? "Scheduling needs an approval for this exact version on every platform. See Approvals below." : "Moving the stage never posts anything. Each platform is published by hand and recorded there."}</p> : null}
      </div>

      {item.blocker ? <p className="mb-3 rounded-lg bg-red-500/10 p-3 text-sm text-red-700 transition-all dark:text-red-300">Blocked ({item.blocker.kind}): {item.blocker.note}</p> : null}
      {item.stageReason && !item.blocker ? <p className="mb-3 rounded-lg bg-muted p-3 text-sm">Last reason: {item.stageReason}</p> : null}
      {item.ipFlags.length ? (
        <div className="mb-3 rounded-lg bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
          <p className="flex items-center gap-1 font-medium"><TriangleAlert className="size-4" /> Rights and IP warnings</p>
          <ul className="mt-1 list-disc pl-5">{item.ipFlags.map((flag) => <li key={flag}>{flag}</li>)}</ul>
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
        <div className="space-y-4">
          <Card collapseKey="content-item-details">
            <CardHeader>
              <CardTitle>Details</CardTitle>
              <CardDescription>{missing.length ? `Still needed before approval: ${missing.join(", ")}.` : "Everything needed for approval is filled in."}</CardDescription>
            </CardHeader>
            <CardContent>
              <EditForm item={item} busy={busy} onSave={(form) => {
                const body = editBody(item, form);
                if (!body) { toast.message("Nothing changed"); return; }
                void run<ContentDetail>("Saved", () => api<ContentDetail>(`/api/content/${item.id}`, { method: "PATCH", headers: agentOrAdminHeaders(), body: JSON.stringify(body) }));
              }} />
            </CardContent>
          </Card>

          <Card collapseKey="content-item-targets">
            <CardHeader><CardTitle>Where it goes</CardTitle><CardDescription>Choosing a platform is not approval. Check a platform to see what would stop it.</CardDescription></CardHeader>
            <CardContent className="space-y-3">
              {detail.targets.length === 0 ? <p className="text-sm text-muted-foreground">No platforms chosen yet.</p> : (
                <ul className="bits-stagger space-y-2">
                  {detail.targets.map((target) => {
                    const check = checks[target.platformAccount];
                    return (
                      <li key={target.platformAccount} data-motion-card className="rounded-xl border p-3 transition-all hover:shadow-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{target.platform} @{target.handle}</span>
                          <Badge variant="secondary">{target.publishState.replace(/_/g, " ")}</Badge>
                          <Button size="sm" variant="outline" disabled={busy} className={`ml-auto ${PRESS}`}
                            onClick={() => void run<PublishCheck>("Checked", () => api<PublishCheck>(`/api/content/${item.id}/publish-check`, { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ platformAccount: target.platformAccount }) }),
                              (result) => setChecks((all) => ({ ...all, [target.platformAccount]: result })))}>
                            <ShieldCheck className="size-4" /> Check
                          </Button>
                        </div>
                        {target.warnings.map((w) => <p key={w} className="mt-1 text-xs text-red-600 dark:text-red-400">{w}</p>)}
                        {check ? (
                          <div className="mt-2 rounded-lg bg-muted/60 p-2 text-xs transition-all">
                            <p className="font-medium">{check.allowed ? "Nothing would stop it." : `Would be stopped (${check.blocks.length}):`}</p>
                            <ul className="list-disc pl-4">{check.blocks.map((b) => <li key={b.rule}>{b.system ? "System rule: " : ""}{b.reason}</li>)}</ul>
                            {check.warnings.length ? <ul className="mt-1 list-disc pl-4 text-amber-700 dark:text-amber-300">{check.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
              {accounts.data?.accounts.length ? (
                <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => {
                  event.preventDefault();
                  const keys = new FormData(event.currentTarget).getAll("account").map(String);
                  void run<ContentDetail>("Platforms saved", () => api<ContentDetail>(`/api/content/${item.id}/targets`, { method: "PUT", headers: agentOrAdminHeaders(), body: JSON.stringify({ accounts: keys }) }));
                }}>
                  {accounts.data.accounts.map((account) => (
                    <label key={account.key} className="flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm transition-colors hover:bg-muted sm:min-h-9">
                      <input type="checkbox" name="account" value={account.key} defaultChecked={targetKeys.has(account.key)} /> {account.platform} @{account.handle}
                    </label>
                  ))}
                  <Button type="submit" variant="outline" disabled={busy} className={PRESS}>Save platforms</Button>
                </form>
              ) : <p className="text-sm text-muted-foreground">Add a platform account first on <Link className="underline" to="/content/accounts">Platform accounts</Link>.</p>}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card collapseKey="content-item-tickets">
            <CardHeader><CardTitle>Tickets</CardTitle><CardDescription>Linked work, both ways.</CardDescription></CardHeader>
            <CardContent className="space-y-2">
              <ul className="space-y-1">
                {detail.links.map((link) => (
                  <li key={link.ticket} className="flex items-center gap-2 text-sm">
                    {link.url ? <a className="font-medium underline-offset-2 hover:underline" href={link.url}>{link.ticket}</a> : <span className="font-medium">{link.ticket}</span>}
                    <Button size="sm" variant="ghost" disabled={busy} className="ml-auto h-9 transition-all active:scale-95"
                      onClick={() => void run<ContentDetail>("Link removed", () => api<ContentDetail>(`/api/content/${item.id}/links/${encodeURIComponent(link.ticket)}`, { method: "DELETE", headers: agentOrAdminHeaders() }))}>Remove</Button>
                  </li>
                ))}
              </ul>
              <form className="flex gap-2" onSubmit={(event) => {
                event.preventDefault();
                const ticket = String(new FormData(event.currentTarget).get("ticket") ?? "").trim();
                if (ticket) void run<ContentDetail>(`Linked ${ticket}`, () => api<ContentDetail>(`/api/content/${item.id}/links`, { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ ticket }) }));
              }}>
                <Input name="ticket" aria-label="Ticket" placeholder="PRJ-123" className="h-11 sm:h-9" />
                <Button type="submit" variant="outline" disabled={busy} className={PRESS}>Link</Button>
              </form>
            </CardContent>
          </Card>

          {/* Remounts when the content version or stage changes, so ticks and approvals are re-read. */}
          <ContentApprovalsPanel key={`${item.contentVersion}-${item.stage}`} itemId={item.id} assets={detail.assets ?? []} onSchedulable={onSchedulable} />
          <ContentPublishingPanel itemId={item.id} />

          {detail.children.length ? (
            <Card collapseKey="content-item-children">
              <CardHeader><CardTitle>Cuts and versions made from this</CardTitle></CardHeader>
              <CardContent><ul className="space-y-1 text-sm">{detail.children.map((c) => <li key={c.id}><Link className="hover:underline" to={`/content/${c.id}`}>{c.id} · {c.title}</Link> <span className="text-muted-foreground">({STAGE_LABEL(c.stage)})</span></li>)}</ul></CardContent>
            </Card>
          ) : null}

          <Card collapseKey="content-item-assets">
            <CardHeader>
              <CardTitle>Files in the library</CardTitle>
              <CardDescription>Exports, takes and references linked to this item.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {(detail.assets ?? []).length ? (
                <ul className="bits-stagger space-y-1">
                  {(detail.assets ?? []).map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-2">
                      <Link className="transition-colors hover:text-primary hover:underline" to={`/content/library/${a.id}`}>{a.id} · {a.title}</Link>
                      {a.isFinal ? <Badge>Final</Badge> : a.isCurrent ? <Badge variant="secondary">Current</Badge> : <span className="text-xs text-muted-foreground">Older version</span>}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-muted-foreground">Nothing linked yet.</p>}
              <Button asChild size="sm" variant="outline" className={PRESS}><Link to={`/content/library?item=${item.id}`}>Open in the library</Link></Button>
            </CardContent>
          </Card>

          <Card collapseKey="content-item-history">
            <CardHeader><CardTitle>History</CardTitle><CardDescription>Who did what, and how.</CardDescription></CardHeader>
            <CardContent>
              <ol className="bits-stagger space-y-2">
                {detail.events.map((event) => (
                  <li key={event.id} className={`rounded-lg p-2 text-sm transition-colors hover:bg-muted/40 ${event.action === "rule_blocked" ? "bg-red-500/10" : ""}`}>
                    <p><span className="font-medium">{describeEvent(event)}</span> <span className="text-muted-foreground">by {event.actor} {VIA_LABEL[event.via] ?? ""}</span></p>
                    {event.note ? <p className="text-xs text-muted-foreground">{event.note}</p> : null}
                    <p className="text-xs tabular-nums text-muted-foreground">{formatWhenTime(event.at)}</p>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>
    </Page>
  );
}
