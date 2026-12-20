import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Check, Mail, ShieldCheck } from "@/components/animate-ui";
import { UserRound } from "lucide-react";
import { Page } from "@/components/page";
import { SettingsNav, SettingsSection } from "@/components/settings-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  accountRequest,
  displayName,
  formatDateTime,
  initialsFor,
  type ProfileResponse,
} from "@/lib/account-client";
import { useSession } from "@/lib/session";

export function ProfilePage() {
  const { session, reload, switchAccount } = useSession();
  const signedIn = session.status === "signed-in" ? session : null;
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!signedIn) {
      setLoading(false);
      return;
    }
    const next = await accountRequest<ProfileResponse>("/api/account/profile");
    setProfile(next);
    setName(next.user.name);
  }, [signedIn]);

  useEffect(() => {
    let cancel = false;
    if (!signedIn) {
      setLoading(false);
      return;
    }
    setLoading(true);
    accountRequest<ProfileResponse>("/api/account/profile")
      .then((next) => {
        if (cancel) return;
        setProfile(next);
        setName(next.user.name);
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
      <Page title="Profile" description="Your personal details across Projects.">
        <SettingsNav />
        <p className="text-sm text-muted-foreground">Accounts appear here once the site owner turns on sign-in.</p>
      </Page>
    );
  }

  const user = profile?.user ?? {
    id: signedIn.user.id,
    email: signedIn.user.email,
    name: signedIn.user.name,
    emailVerified: true,
    createdAt: "",
    updatedAt: "",
  };
  const shownName = displayName(user.name, user.email);
  const activeAccount = profile?.account ?? signedIn.account;

  const saveName = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error("Add a display name first.");
      return;
    }
    setSaving(true);
    void accountRequest<{ ok: true; user: { id: string; email: string; name: string } }>("/api/account/profile", "PATCH", {
      name: trimmed,
    })
      .then(async (result) => {
        toast.success("Profile updated");
        setProfile((current) => (current ? { ...current, user: { ...current.user, name: result.user.name } } : current));
        setName(result.user.name);
        await reload();
      })
      .catch((error: Error) => toast.error(error.message))
      .finally(() => setSaving(false));
  };

  const switchTo = (accountId: string) => {
    if (accountId === activeAccount.id) return;
    setSwitching(accountId);
    void switchAccount(accountId)
      .then(async () => {
        await load();
        toast.success("Switched account");
      })
      .catch((error: Error) => toast.error(error.message))
      .finally(() => setSwitching(null));
  };

  return (
    <Page title="Profile" description="Your personal details across Projects.">
      <SettingsNav />
      <div className="bits-stagger grid max-w-4xl gap-4">
        <SettingsSection title="Your profile" description="This is how you appear in account menus and invitations.">
          {loading ? (
            <div className="space-y-4" role="status" aria-busy="true" aria-label="Loading profile">
              <div className="flex items-center gap-4">
                <Skeleton className="size-16 rounded-2xl" />
                <div className="space-y-2">
                  <Skeleton className="h-5 w-40" />
                  <Skeleton className="h-4 w-56" />
                </div>
              </div>
              <Skeleton className="h-9 w-full max-w-sm" />
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <div
                  className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-primary/75 text-xl font-semibold text-primary-foreground shadow-sm"
                  aria-hidden
                >
                  {initialsFor(shownName)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-lg font-semibold tracking-tight">{shownName}</h2>
                    <Badge variant="secondary" className="capitalize">{activeAccount.role}</Badge>
                    {profile?.siteAdmin ? <Badge variant="outline">Site owner</Badge> : null}
                  </div>
                  <p className="truncate text-sm text-muted-foreground">{user.email}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {user.name.trim() ? `Display name: ${user.name}` : "No display name set yet"}
                    {user.createdAt ? ` · Member since ${formatDateTime(user.createdAt)}` : ""}
                  </p>
                </div>
              </div>

              <form className="grid max-w-xl gap-3" onSubmit={saveName}>
                <div className="grid gap-1.5">
                  <Label htmlFor="profile-name" className="text-xs font-medium text-muted-foreground">
                    Display name
                  </Label>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      id="profile-name"
                      name="name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="How should we address you?"
                      maxLength={100}
                      required
                      className="h-9 min-w-48 flex-1"
                    />
                    <Button type="submit" disabled={saving || name.trim() === user.name}>
                      {saving ? "Saving…" : "Save changes"}
                    </Button>
                  </div>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  Your display name appears beside your signed-in email. It does not change your sign-in address or invitation.
                </p>
              </form>
            </>
          )}
        </SettingsSection>

        <SettingsSection
          title="Email address"
          description="Used for one-time sign-in links and account invitations."
        >
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Mail className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{user.email}</p>
              <p className="text-xs text-muted-foreground">
                {user.emailVerified ? "Verified for sign-in and account recovery" : "Verification pending"}
              </p>
            </div>
            {user.emailVerified ? (
              <Badge variant="secondary" className="gap-1">
                <Check className="size-3" aria-hidden />
                Verified
              </Badge>
            ) : null}
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            Sign-in emails are tied to your invitation and cannot be changed from this page. Ask the site owner to invite your new address if you need to move accounts.
          </p>
        </SettingsSection>

        <SettingsSection
          title="Accounts"
          description="You can belong to more than one workspace. Switch between the accounts you have access to from here or the account menu."
        >
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border/70">
            {(profile?.accounts ?? signedIn.accounts).map((account) => {
              const active = account.id === activeAccount.id;
              return (
                <li key={account.id} className="flex flex-wrap items-center gap-3 px-3.5 py-3 text-sm">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                    <UserRound className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{account.name}</p>
                    <p className="text-xs capitalize text-muted-foreground">{account.role}</p>
                  </div>
                  {active ? (
                    <Badge variant="default">Current account</Badge>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={switching === account.id}
                      onClick={() => switchTo(account.id)}
                    >
                      {switching === account.id ? "Switching…" : "Switch to account"}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="size-3.5 text-primary" />
              Each account has its own projects, tickets and agent tokens.
            </span>
            <Link to="/settings/account" className="font-medium text-primary underline-offset-4 hover:underline">
              Manage this account
            </Link>
          </p>
        </SettingsSection>
      </div>
    </Page>
  );
}
