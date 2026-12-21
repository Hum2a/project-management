/**
 * Approvals panel on a content item (PRJ-1840): checklists for this version,
 * a decision per platform, rights records and Humza's IP decision.
 * Approving never publishes; scheduling needs every platform approved.
 */
import { CircleAlert, ShieldCheck, TriangleAlert } from "@/components/animate-ui";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StatusDot } from "@/components/ui-kit";
import { agentOrAdminHeaders, api, useApi } from "@/lib/api";
import {
  RIGHTS_KINDS, STATUS_LABEL, STATUS_TONE, VIDEO_TYPES, rightsKindLabel,
  type Approval, type ApprovalsView, type ChecklistLine, type RightsRecord,
} from "@/lib/content-approvals";
import { formatWhenTime } from "@/lib/format";

const SELECT = "h-11 rounded-md border border-input bg-background px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9";
const PRESS = "h-11 transition-all hover:scale-[1.02] active:scale-95 sm:h-9";

interface AssetChoice { id: string; title: string; kind: string; isCurrent: boolean }

export function ContentApprovalsPanel({ itemId, assets, onSchedulable }: { itemId: string; assets: AssetChoice[]; onSchedulable: (ready: boolean) => void }) {
  const query = useApi<ApprovalsView>(`/api/content/${encodeURIComponent(itemId)}/approvals`);
  const [fresh, setFresh] = useState<ApprovalsView | null>(null);
  const [busy, setBusy] = useState(false);
  const [deciding, setDeciding] = useState<{ account: string; decision: Approval["decision"] } | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const [addingRights, setAddingRights] = useState(false);
  const view = fresh && fresh.item.contentVersion >= (query.data?.item.contentVersion ?? 0) ? fresh : query.data;
  useEffect(() => { onSchedulable(Boolean(view?.canSchedule)); }, [view?.canSchedule, onSchedulable]);

  async function run(label: string, call: () => Promise<ApprovalsView | { view: ApprovalsView }>) {
    setBusy(true);
    try {
      const result = await call();
      setFresh("view" in result ? result.view : result);
      toast.success(label);
      setDeciding(null);
      setWithdrawing(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That did not work");
    } finally { setBusy(false); }
  }

  if (!view) {
    return <Card collapseKey="content-item-approvals"><CardHeader><CardTitle>Approvals</CardTitle><CardDescription>{query.error ?? "Loading…"}</CardDescription></CardHeader></Card>;
  }
  const version = view.item.contentVersion;
  const videos = assets.filter((a) => a.kind === "video" && a.isCurrent);
  const needsFile = VIDEO_TYPES.has(view.item.type);

  const tick = (list: "review" | "rights", line: ChecklistLine) =>
    void run(line.checked ? "Unticked" : "Ticked", () => api<ApprovalsView>(`/api/content/${encodeURIComponent(itemId)}/checks`, {
      method: "PUT", headers: agentOrAdminHeaders(), body: JSON.stringify({ list, label: line.label, checked: !line.checked }) }));

  function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deciding) return;
    const form = new FormData(event.currentTarget);
    const note = String(form.get("note") ?? "").trim();
    const assetId = String(form.get("assetId") ?? "") || undefined;
    void run(deciding.decision === "approved" ? `Approved for ${deciding.account}` : "Decision recorded", () => api<{ view: ApprovalsView }>(`/api/content/${encodeURIComponent(itemId)}/approvals`, {
      method: "POST", headers: agentOrAdminHeaders(),
      body: JSON.stringify({ platformAccount: deciding.account, decision: deciding.decision, expectedVersion: version, ...(note ? { note } : {}), ...(assetId ? { assetId } : {}) }) }));
  }

  function withdraw(event: FormEvent<HTMLFormElement>, approval: string) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    void run("Approval withdrawn", () => api<{ view: ApprovalsView }>(`/api/content/${encodeURIComponent(itemId)}/approvals/${encodeURIComponent(approval)}/revoke`, {
      method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({ reason }) }));
  }

  async function addRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim() || undefined;
    setBusy(true);
    try {
      await api<RightsRecord>("/api/content/rights", { method: "POST", headers: agentOrAdminHeaders(), body: JSON.stringify({
        kind: text("kind"), decision: text("decision") ?? null, holder: text("holder"), terms: text("terms"), evidenceUrl: text("evidenceUrl"), expiresOn: text("expiresOn"), itemId }) });
      toast.success("Rights record kept");
      setAddingRights(false);
      setFresh(await api<ApprovalsView>(`/api/content/${encodeURIComponent(itemId)}/approvals`, { headers: agentOrAdminHeaders() }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That did not work");
    } finally { setBusy(false); }
  }

  return (
    <>
      <Card collapseKey="content-item-checklists">
        <CardHeader>
          <CardTitle>Checklists</CardTitle>
          <CardDescription>Ticks count for this version ({version}) only. Changing the title, summary, details or characters means checking again.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm sm:grid-cols-2">
          {(["review", "rights"] as const).map((list) => (
            <fieldset key={list} className="space-y-2">
              <legend className="font-medium">{list === "review" ? "Review" : "Rights"}</legend>
              {view.checklist[list].map((line) => (
                <label key={line.label} className="flex items-start gap-2 rounded-md p-1 transition-colors hover:bg-muted/60">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={line.checked} disabled={busy} onChange={() => tick(list, line)} />
                  <span>
                    {line.label}
                    {line.checked && line.checkedBy ? <span className="block text-xs text-muted-foreground">Checked by {line.checkedBy}{line.checkedAt ? `, ${formatWhenTime(line.checkedAt)}` : ""}</span> : null}
                    {line.stale ? <span className="block text-xs text-amber-700 dark:text-amber-300">Checked on an earlier version: check again</span> : null}
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        </CardContent>
      </Card>

      <Card collapseKey="content-item-approvals">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4" /> Approvals</CardTitle>
          <CardDescription>
            Each platform needs its own approval for version {version}. Only a person signed in here can approve. Approving never posts anything: you still publish by hand.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {view.blockers.length ? (
            <div className="rounded-lg bg-amber-500/10 p-3 text-amber-800 dark:text-amber-200">
              <p className="flex items-center gap-1 font-medium"><TriangleAlert className="size-4" /> Before anyone can approve</p>
              <ul className="mt-1 list-disc pl-5">{view.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
            </div>
          ) : null}
          {view.approvals.targets.length === 0 ? <p className="text-muted-foreground">Add a platform under "Where it goes" first.</p> : null}
          {view.approvals.targets.map((target) => (
            <div key={target.platformAccount} className="rounded-lg border p-3 transition-all duration-200 hover:shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusDot tone={STATUS_TONE[target.status]} />
                <span className="font-medium">{target.platformAccount}</span>
                <Badge variant={target.status === "approved" ? "default" : "secondary"}>{STATUS_LABEL[target.status]}</Badge>
                <span className="text-xs text-muted-foreground">{target.reason}</span>
                <div className="ml-auto flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy || view.blockers.length > 0} className={PRESS} onClick={() => setDeciding({ account: target.platformAccount, decision: "approved" })}>Approve</Button>
                  <Button size="sm" variant="outline" disabled={busy} className={PRESS} onClick={() => setDeciding({ account: target.platformAccount, decision: "changes_requested" })}>Ask for changes</Button>
                  <Button size="sm" variant="outline" disabled={busy} className={PRESS} onClick={() => setDeciding({ account: target.platformAccount, decision: "rejected" })}>Reject</Button>
                  {target.approval && !target.approval.revokedAt && target.status === "approved" ? (
                    <Button size="sm" variant="ghost" disabled={busy} className={PRESS} onClick={() => setWithdrawing(target.approval!.id)}>Withdraw</Button>
                  ) : null}
                </div>
              </div>
              {deciding?.account === target.platformAccount ? (
                <form onSubmit={decide} className="mt-3 space-y-2 animate-in fade-in slide-in-from-top-1">
                  <p className="font-medium">{deciding.decision === "approved" ? `Approve version ${version} for ${target.platformAccount}` : deciding.decision === "rejected" ? "Reject it for this platform" : "What needs to change?"}</p>
                  {deciding.decision === "approved" && needsFile ? (
                    <label className="block space-y-1">
                      <span className="text-xs text-muted-foreground">The exact file you are approving (its frame rate must be measured on the file)</span>
                      <select name="assetId" required className={`${SELECT} w-full`} defaultValue="">
                        <option value="" disabled>Choose a current video</option>
                        {videos.map((a) => <option key={a.id} value={a.id}>{a.id} · {a.title}</option>)}
                      </select>
                    </label>
                  ) : null}
                  <Textarea name="note" aria-label="Note" placeholder={deciding.decision === "approved" ? "Note (optional)" : "Say why (needed)"} required={deciding.decision !== "approved"} maxLength={2000} />
                  <div className="flex gap-2">
                    <Button type="submit" disabled={busy} className={PRESS}>{deciding.decision === "approved" ? "Record approval" : "Record decision"}</Button>
                    <Button type="button" variant="ghost" className={PRESS} onClick={() => setDeciding(null)}>Cancel</Button>
                  </div>
                </form>
              ) : null}
              {withdrawing && withdrawing === target.approval?.id ? (
                <form onSubmit={(e) => withdraw(e, withdrawing)} className="mt-3 flex flex-wrap gap-2 animate-in fade-in slide-in-from-top-1">
                  <Input name="reason" aria-label="Why it is withdrawn" placeholder="Why it is withdrawn" required minLength={3} className="h-11 flex-1 sm:h-9" />
                  <Button type="submit" disabled={busy} className={PRESS}>Withdraw approval</Button>
                  <Button type="button" variant="ghost" className={PRESS} onClick={() => setWithdrawing(null)}>Cancel</Button>
                </form>
              ) : null}
            </div>
          ))}
          {view.canSchedule ? <p className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300"><ShieldCheck className="size-4" /> Every platform is approved for this version: it can be scheduled.</p> : null}
          {view.history.length ? (
            <details className="rounded-lg bg-muted/50 p-2">
              <summary className="cursor-pointer text-xs font-medium">Decision history ({view.history.length})</summary>
              <ul className="mt-2 space-y-1 text-xs">
                {view.history.map((a) => (
                  <li key={a.id} className={a.revokedAt ? "text-muted-foreground line-through" : undefined}>
                    {a.id}: {STATUS_LABEL[a.decision === "approved" ? "approved" : a.decision]} for {a.platformAccount}, version {a.itemVersion}{a.assetId ? ` (${a.assetId})` : ""} by {a.decidedBy}
                    {a.decidedAt ? `, ${formatWhenTime(a.decidedAt)}` : ""}{a.note ? `: ${a.note}` : ""}{a.revokeReason ? ` (withdrawn: ${a.revokeReason})` : ""}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </CardContent>
      </Card>

      <Card collapseKey="content-item-rights">
        <CardHeader>
          <CardTitle>Rights records</CardTitle>
          <CardDescription>
            Licences, permissions and Humza's IP decisions. {view.ipDecision === "allow" ? "Humza has allowed this item." : view.ipDecision === "deny" ? "Humza has said no to this item." : "No IP decision recorded."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {view.rights.length === 0 ? <p className="text-muted-foreground">Nothing recorded yet.</p> : null}
          <ul className="space-y-2">
            {view.rights.map((r) => (
              <li key={r.id} className={`rounded-md border p-2 ${r.revokedAt || r.expired ? "opacity-60" : ""}`}>
                <span className="font-medium">{r.id} · {rightsKindLabel(r.kind)}</span>
                {r.decision ? <Badge className="ml-2" variant={r.decision === "allow" ? "default" : "destructive"}>{r.decision === "allow" ? "Allowed" : "Not allowed"}</Badge> : null}
                {r.revokedAt ? <Badge className="ml-2" variant="secondary">Withdrawn</Badge> : r.expired ? <Badge className="ml-2" variant="secondary">Expired</Badge> : null}
                <p className="text-xs text-muted-foreground">
                  {[r.holder, r.terms, r.expiresOn ? `until ${r.expiresOn}` : null, r.assetId].filter(Boolean).join(" · ")} · by {r.recordedBy}
                  {r.evidenceUrl ? <> · <a className="underline" href={r.evidenceUrl} target="_blank" rel="noreferrer">evidence</a></> : null}
                </p>
              </li>
            ))}
          </ul>
          {addingRights ? (
            <form onSubmit={(e) => void addRecord(e)} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 animate-in fade-in slide-in-from-top-1">
              <label className="space-y-1"><span className="text-xs text-muted-foreground">Kind</span>
                <select name="kind" className={`${SELECT} w-full`} defaultValue="licence">{RIGHTS_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select></label>
              <label className="space-y-1"><span className="text-xs text-muted-foreground">Decision (IP decisions)</span>
                <select name="decision" className={`${SELECT} w-full`} defaultValue=""><option value="">None</option><option value="allow">Allow</option><option value="deny">Do not allow</option></select></label>
              <label className="space-y-1"><span className="text-xs text-muted-foreground">Who holds the rights</span><Input name="holder" className="h-11 sm:h-9" /></label>
              <label className="space-y-1"><span className="text-xs text-muted-foreground">Ends on</span><Input name="expiresOn" type="date" className="h-11 sm:h-9" /></label>
              <label className="space-y-1 sm:col-span-2"><span className="text-xs text-muted-foreground">Terms or reason</span><Textarea name="terms" maxLength={4000} /></label>
              <label className="space-y-1 sm:col-span-2"><span className="text-xs text-muted-foreground">Evidence link (https)</span><Input name="evidenceUrl" type="url" className="h-11 sm:h-9" /></label>
              <div className="flex gap-2 sm:col-span-2">
                <Button type="submit" disabled={busy} className={PRESS}>Keep record</Button>
                <Button type="button" variant="ghost" className={PRESS} onClick={() => setAddingRights(false)}>Cancel</Button>
              </div>
            </form>
          ) : (
            <Button variant="outline" disabled={busy} className={PRESS} onClick={() => setAddingRights(true)}><CircleAlert className="size-4" /> Add a rights record</Button>
          )}
        </CardContent>
      </Card>
    </>
  );
}
