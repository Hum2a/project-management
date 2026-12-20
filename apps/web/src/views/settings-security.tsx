import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Mail, ShieldCheck } from "@/components/animate-ui";
import { Laptop, MonitorSmartphone, Smartphone } from "lucide-react";
import type { SignInMethods } from "@pm/core";
import { Page } from "@/components/page";
import { SettingsNav, SettingsSection } from "@/components/settings-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  accountRequest,
  describeSession,
  formatDateTime,
  type SessionsResponse,
  type SessionRecord,
} from "@/lib/account-client";
import { useSession } from "@/lib/session";

function isMobileAgent(userAgent: string | null): boolean {
  return Boolean(userAgent && /iPhone|iPad|iPod|Android|Mobile/i.test(userAgent));
}

function SessionIcon({ session }: { session: SessionRecord }) {
  const Icon = isMobileAgent(session.userAgent) ? Smartphone : Laptop;
  return <Icon className="size-4" aria-hidden />;
}

export function SecurityPage() {
  const { session, signOut } = useSession();
  const signedIn = session.status === "signed-in" ? session : null;
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [methods, setMethods] = useState<SignInMethods | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmEverywhere, setConfirmEverywhere] = useState(false);

  const loadSessions = useCallback(async () => {
    const result = await accountRequest<SessionsResponse>("/api/account/sessions");
    setSessions(result.sessions);
  }, []);

  useEffect(() => {
    let cancel = false;
    if (!signedIn) {
      setLoading(false);
      return;
    }
    setLoading(true);
    Promise.all([
      accountRequest<SessionsResponse>("/api/account/sessions"),
      fetch("/api/auth/methods")
        .then((response) => response.json())
        .then((body: { methods?: SignInMethods }) => body.methods ?? { link: false, google: false })
        .catch(() => ({ link: false, google: false }) as SignInMethods),
    ])
      .then(([sessionData, signInMethods]) => {
        if (cancel) return;
        setSessions(sessionData.sessions);
        setMethods(signInMethods);
      })
      .catch((error: Error) => {
        if (!cancel) toast.error(error.message);
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => {
      cancel = true;
    };
  }, [signedIn]);

  if (!signedIn) {
    return (
      <Page title="Sessions & security" description="Manage where you are signed in and how you sign in.">
        <SettingsNav />
        <p className="text-sm text-muted-foreground">Accounts appear here once the site owner turns on sign-in.</p>
      </Page>
    );
  }

  const current = sessions.find((item) => item.current) ?? sessions[0] ?? null;

  const signOutNow = (everywhere: boolean) => {
    setBusy(everywhere ? "logout-all" : "logout");
    void signOut(everywhere)
      .then(() => {
        toast.success(everywhere ? "Signed out of every session" : "Signed out");
      })
      .catch((error: Error) => toast.error(error.message))
      .finally(() => {
        setBusy(null);
        setConfirmEverywhere(false);
      });
  };

  const revoke = (sessionId: string) => {
    setBusy(`revoke:${sessionId}`);
    void accountRequest(`/api/account/sessions/${encodeURIComponent(sessionId)}`, "DELETE")
      .then(async () => {
        toast.success("Session ended");
        await loadSessions();
      })
      .catch((error: Error) => toast.error(error.message))
      .finally(() => setBusy(null));
  };

  const revokeOthers = () => {
    setBusy("revoke-others");
    void accountRequest<{ ok: true; revoked: number }>("/api/account/sessions/revoke-others", "POST")
      .then(async (result) => {
        toast.success(result.revoked === 1 ? "Signed out 1 other session" : `Signed out ${result.revoked} other sessions`);
        await loadSessions();
      })
      .catch((error: Error) => toast.error(error.message))
      .finally(() => setBusy(null));
  };

  const otherSessions = sessions.filter((item) => !item.current).length;

  return (
    <Page
      title="Sessions & security"
      description="See where you are signed in, end sessions you do not recognise, and sign out."
    >
      <SettingsNav />
      <div className="bits-stagger grid max-w-4xl gap-4">
        <SettingsSection
          title="Current session"
          description="Sessions last 7 days and refresh with activity and use a secure, HttpOnly cookie. Signing out ends this browser's session."
          action={
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => signOutNow(false)}
            >
              {busy === "logout" ? "Signing out…" : "Sign out"}
            </Button>
          }
        >
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <MonitorSmartphone className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{signedIn.user.email}</p>
              <p className="text-xs text-muted-foreground">
                {signedIn.account.name} · <span className="capitalize">{signedIn.account.role}</span>
                {current ? ` · expires ${formatDateTime(current.expiresAt)}` : ""}
              </p>
            </div>
            <Badge variant="secondary">This device</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="size-3.5 text-primary" />
              HttpOnly cookie, SameSite Strict
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Smartphone className="size-3.5 text-primary" />
              Sign out everywhere also ends other browsers
            </span>
          </div>
        </SettingsSection>

        <SettingsSection
          title="Active sessions"
          description="Browsers currently signed in as you. Revoking a session signs that browser out immediately."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null || otherSessions === 0}
                onClick={revokeOthers}
              >
                {busy === "revoke-others" ? "Signing out…" : "Sign out other sessions"}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy !== null}
                onClick={() => setConfirmEverywhere(true)}
              >
                Sign out everywhere
              </Button>
            </div>
          }
        >
          {loading ? (
            <div className="space-y-2" role="status" aria-busy="true" aria-label="Loading sessions">
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
            </div>
          ) : sessions.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-3.5 py-5 text-sm text-muted-foreground">
              No active sessions were found. Sign out or reload to refresh this list.
            </p>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border/70">
              {sessions
                .slice()
                .sort((left, right) => Number(right.current) - Number(left.current) || right.createdAt.localeCompare(left.createdAt))
                .map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-3 px-3.5 py-3 text-sm">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                      <SessionIcon session={item} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-medium">{describeSession(item.userAgent)}</p>
                        {item.current ? <Badge variant="secondary">Current</Badge> : null}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Started {formatDateTime(item.createdAt)} · expires {formatDateTime(item.expiresAt)}
                        {item.ipAddress ? ` · ${item.ipAddress}` : ""}
                      </p>
                    </div>
                    {item.current ? (
                      <span className="text-xs text-muted-foreground">Manage above</span>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy !== null}
                        onClick={() => revoke(item.id)}
                      >
                        {busy === `revoke:${item.id}` ? "Revoking…" : "Revoke"}
                      </Button>
                    )}
                  </li>
                ))}
            </ul>
          )}
        </SettingsSection>

        <SettingsSection
          title="Sign-in methods"
          description="Projects is passwordless. Sign-in uses a one-time email link or Google with your invited address."
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="flex items-center gap-3 rounded-xl border border-border/70 bg-muted/25 px-3.5 py-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Mail className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">Email one-time link</p>
                <p className="text-xs text-muted-foreground">Works once, expires in 15 minutes</p>
              </div>
              <Badge variant={methods?.link ? "secondary" : "outline"}>{methods?.link ? "Available" : "Not set up"}</Badge>
            </div>
            <div className="flex items-center gap-3 rounded-xl border border-border/70 bg-muted/25 px-3.5 py-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <ShieldCheck className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">Continue with Google</p>
                <p className="text-xs text-muted-foreground">Verified address only, links securely</p>
              </div>
              <Badge variant={methods?.google ? "secondary" : "outline"}>{methods?.google ? "Available" : "Not set up"}</Badge>
            </div>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            No passwords are stored for your account. If you see a session you do not recognise, revoke it and sign out everywhere, then sign in again with a fresh link.
          </p>
        </SettingsSection>
      </div>

      <Dialog open={confirmEverywhere} onOpenChange={setConfirmEverywhere}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Sign out everywhere?</DialogTitle>
            <DialogDescription>
              This ends every active session for {signedIn.user.email}, including this browser. You will need a new sign-in link or Google sign-in to get back in.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy !== null} onClick={() => setConfirmEverywhere(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy !== null} onClick={() => signOutNow(true)}>
              {busy === "logout-all" ? "Signing out…" : "Sign out everywhere"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
