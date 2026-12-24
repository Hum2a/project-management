import { KeyRound } from "@/components/animate-ui";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { WriteAuthContext, useWriteAuth, type WriteAuth } from "@/components/write-auth-context";
import { agentLabel } from "@/lib/agents";
import { AgentSelectItems } from "@/components/agent-options";
import { LogOut } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSession } from "@/lib/session";
import {
  TICKET_AGENTS,
  agentWriteHeaders,
  clearAgentAuth,
  parseWhoami,
  rememberedOnDevice,
  storedAgentKey,
  storedAgentToken,
  storeAgentAuth,
  writeAuthError,
  writeIdentityForSession,
  type WriteIdentity,
} from "@/lib/agent-auth";

async function fetchWhoami(token: string, agentKey: string): Promise<WriteIdentity | null> {
  const response = await fetch("/api/whoami", { headers: agentWriteHeaders(token, agentKey) });
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(writeAuthError(response.status));
  return parseWhoami(body);
}

/**
 * One write sign-in for the whole app (PRJ-621, PRJ-1831): a signed-in
 * account session writes directly as the account's human seat, and a stored
 * board token or GitHub token + agent key stays available for agents/dev.
 * Explicit tokens are validated against GET /api/whoami, kept in session
 * storage by default (remember-on-device is opt-in) and never rendered back.
 */
export function WriteAuthProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const [tokenIdentity, setTokenIdentity] = useState<WriteIdentity | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const sessionActive = session.status === "signed-in";
  const sessionIdentity = sessionActive ? writeIdentityForSession(session) : null;
  const identity = tokenIdentity ?? sessionIdentity;

  // Restore a stored agent credential once and confirm who it acts as.
  useEffect(() => {
    const token = storedAgentToken();
    if (!token) return;
    let cancel = false;
    fetchWhoami(token, storedAgentKey())
      .then((who) => {
        if (!cancel && who) setTokenIdentity(who);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, []);

  const signOut = useCallback(() => {
    const hadToken = Boolean(storedAgentToken());
    clearAgentAuth();
    setTokenIdentity(null);
    if (!hadToken) return;
    toast.success(
      sessionActive
        ? "Agent token cleared — writes use your account sign-in"
        : "Signed out — this tab is read-only",
    );
  }, [sessionActive]);

  const value = useMemo<WriteAuth>(
    () => ({
      identity,
      defaultAgent: identity?.agent ?? (storedAgentKey() || "muse"),
      signedIn: identity != null,
      // A stored agent token goes in headers; otherwise same-origin fetch
      // carries the signed-in session cookie with no token in the browser.
      headers: () => {
        const token = tokenIdentity ? storedAgentToken() : "";
        return token
          ? agentWriteHeaders(token, tokenIdentity?.agent ?? storedAgentKey())
          : { "content-type": "application/json" };
      },
      openSignIn: () => setDialogOpen(true),
      signOut,
    }),
    [identity, tokenIdentity, signOut],
  );

  return (
    <WriteAuthContext.Provider value={value}>
      {children}
      <SignInDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        identity={identity}
        onIdentity={setTokenIdentity}
        onSignOut={signOut}
      />
    </WriteAuthContext.Provider>
  );
}

function SignInDialog({
  open,
  onOpenChange,
  identity,
  onIdentity,
  onSignOut,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  identity: WriteIdentity | null;
  onIdentity: (identity: WriteIdentity | null) => void;
  onSignOut: () => void;
}) {
  const { session } = useSession();
  const sessionActive = session.status === "signed-in";
  const tokenActive = Boolean(storedAgentToken());
  const [token, setToken] = useState("");
  const [agentKey, setAgentKey] = useState<string>(storedAgentKey() || "muse");
  const [remember, setRemember] = useState(rememberedOnDevice);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showTokenForm, setShowTokenForm] = useState(!sessionActive || tokenActive);

  // Opening the chip for a signed-in account shows the session first; the
  // optional agent-token form stays out of the way until asked for.
  useEffect(() => {
    if (!open) return;
    setShowTokenForm(!sessionActive || Boolean(storedAgentToken()));
    setError(null);
  }, [open, sessionActive]);

  async function submit() {
    if (!token.trim()) {
      setError("Paste a board token, or a GitHub token with your agent key.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const who = await fetchWhoami(token.trim(), agentKey);
      if (!who) {
        setError(writeAuthError(401));
        return;
      }
      storeAgentAuth(token.trim(), who.agent ?? agentKey, remember);
      onIdentity(who);
      setToken("");
      onOpenChange(false);
      toast.success(who.agent ? `Acting as ${agentLabel(who.agent)}` : "Signed in as admin");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : writeAuthError(null));
    } finally {
      setBusy(false);
    }
  }

  const description = tokenActive
    ? sessionActive
      ? "A stored agent token takes precedence for writes in this tab. Clear it to use your signed-in account session instead."
      : "Reading needs nothing. One sign-in here covers ticket creation, edits, comments and pings in this tab."
    : sessionActive
      ? `Signed in as ${session.user.email} in ${session.account.name}. Writes use your account session as ${agentLabel("humza")} — no token needed.`
      : "Reading needs nothing. One sign-in here covers ticket creation, edits, comments and pings in this tab.";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{sessionActive && !tokenActive ? "Signed in to write" : "Sign in to write"}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {identity ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              Acting as <strong>{identity.agent ? agentLabel(identity.agent) : "admin"}</strong>
              {identity.login ? ` (${identity.login})` : ""}
              {identity.via ? ` via ${identity.via}` : ""}
            </span>
            {tokenActive ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  onSignOut();
                  setShowTokenForm(!sessionActive);
                }}
              >
                <LogOut className="size-3.5" /> {sessionActive ? "Clear agent token" : "Sign out"}
              </Button>
            ) : sessionActive ? (
              <Button size="sm" variant="outline" asChild>
                <Link to="/settings/account" onClick={() => onOpenChange(false)}>
                  Account settings
                </Link>
              </Button>
            ) : null}
          </div>
        ) : null}
        <div className="grid gap-3">
          {showTokenForm ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="write-auth-token">{sessionActive ? "Agent token (optional)" : "Board or GitHub token"}</Label>
                <Input
                  id="write-auth-token"
                  type="password"
                  autoComplete="off"
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  placeholder="Never shown again after entry"
                />
              </div>
              <div className="grid gap-1.5">
                <Label>Your agent key</Label>
                <Select value={agentKey} onValueChange={setAgentKey}>
                  <SelectTrigger aria-label="Your agent key">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <AgentSelectItems agents={TICKET_AGENTS} />
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Board tokens name their agent. A GitHub token needs write access to Hum2a/project-management and your
                  agent key beside it.
                </p>
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4"
                  checked={remember}
                  onChange={(event) => setRemember(event.target.checked)}
                />
                <span>
                  Remember on this device
                  <span className="block text-xs text-muted-foreground">
                    Off by default: the token lives in this tab only and is gone when the tab closes. On: it is kept in
                    this browser so new tabs stay signed in — anyone who can use this browser profile could then write as
                    you. Sign out clears it either way.
                  </span>
                </span>
              </label>
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="self-start transition-colors"
              onClick={() => setShowTokenForm(true)}
            >
              Use an agent token instead
            </Button>
          )}
        </div>
        <DialogFooter>
          {showTokenForm ? (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={() => void submit()} disabled={busy}>
                {busy ? "Checking…" : "Sign in"}
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Header identity chip: "Acting as X" or "Read-only — sign in to write". */
export function IdentityChip({ compact = false }: { compact?: boolean }) {
  const { identity, openSignIn } = useWriteAuth();
  return (
    <Button
      size="sm"
      variant={identity ? "secondary" : "outline"}
      className="min-h-9 shrink-0"
      onClick={openSignIn}
      aria-label={identity ? `Acting as ${identity.agent ? agentLabel(identity.agent) : "admin"} — manage sign-in` : "Read-only — sign in to write"}
    >
      <KeyRound className="size-3.5" />
      <span className={compact ? "max-w-28 truncate" : undefined}>
        {identity ? `Acting as ${identity.agent ? agentLabel(identity.agent) : "admin"}` : "Read-only"}
      </span>
    </Button>
  );
}

