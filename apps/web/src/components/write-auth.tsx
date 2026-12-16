import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { KeyRound, LogOut } from "lucide-react";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
  type WriteIdentity,
} from "@/lib/agent-auth";
import { agentLabel } from "@/lib/agents";

interface WriteAuth {
  identity: WriteIdentity | null;
  /** Agent key forms should default to (identity first, then stored key). */
  defaultAgent: string;
  signedIn: boolean;
  headers: () => HeadersInit;
  openSignIn: () => void;
  signOut: () => void;
}

const WriteAuthContext = createContext<WriteAuth>({
  identity: null,
  defaultAgent: "muse",
  signedIn: false,
  headers: () => agentWriteHeaders(storedAgentToken(), storedAgentKey()),
  openSignIn: () => undefined,
  signOut: () => undefined,
});

export function useWriteAuth(): WriteAuth {
  return useContext(WriteAuthContext);
}

async function fetchWhoami(token: string, agentKey: string): Promise<WriteIdentity | null> {
  const response = await fetch("/api/whoami", { headers: agentWriteHeaders(token, agentKey) });
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(writeAuthError(response.status));
  return parseWhoami(body);
}

/**
 * One write sign-in for the whole app (PRJ-621): board token, or GitHub
 * token + agent key, validated against GET /api/whoami. Session storage by
 * default; "remember on this device" is opt-in local storage. The token is
 * never rendered back after entry.
 */
export function WriteAuthProvider({ children }: { children: ReactNode }) {
  const [identity, setIdentity] = useState<WriteIdentity | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  // Restore a stored credential once and confirm who it acts as.
  useEffect(() => {
    const token = storedAgentToken();
    if (!token) return;
    let cancel = false;
    fetchWhoami(token, storedAgentKey())
      .then((who) => {
        if (!cancel && who) setIdentity(who);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, []);

  const signOut = useCallback(() => {
    clearAgentAuth();
    setIdentity(null);
    toast.success("Signed out — this tab is read-only");
  }, []);

  const value = useMemo<WriteAuth>(
    () => ({
      identity,
      defaultAgent: identity?.agent ?? (storedAgentKey() || "muse"),
      signedIn: identity != null,
      headers: () => agentWriteHeaders(storedAgentToken(), identity?.agent ?? storedAgentKey()),
      openSignIn: () => setDialogOpen(true),
      signOut,
    }),
    [identity, signOut],
  );

  return (
    <WriteAuthContext.Provider value={value}>
      {children}
      <SignInDialog open={dialogOpen} onOpenChange={setDialogOpen} identity={identity} onIdentity={setIdentity} onSignOut={signOut} />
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
  const [token, setToken] = useState("");
  const [agentKey, setAgentKey] = useState<string>(storedAgentKey() || "muse");
  const [remember, setRemember] = useState(rememberedOnDevice);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Sign in to write</DialogTitle>
          <DialogDescription>
            Reading needs nothing. One sign-in here covers ticket creation, edits, comments and pings in this tab.
          </DialogDescription>
        </DialogHeader>
        {identity ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              Acting as <strong>{identity.agent ? agentLabel(identity.agent) : "admin"}</strong>
              {identity.login ? ` (${identity.login})` : ""}
              {identity.via ? ` via ${identity.via}` : ""}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                onSignOut();
                onOpenChange(false);
              }}
            >
              <LogOut className="size-3.5" /> Sign out
            </Button>
          </div>
        ) : null}
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="write-auth-token">Board or GitHub token</Label>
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
                {TICKET_AGENTS.map((key) => (
                  <SelectItem key={key} value={key}>
                    {agentLabel(key)}
                  </SelectItem>
                ))}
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
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy}>
            {busy ? "Checking…" : "Sign in"}
          </Button>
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
      aria-label={identity ? `Acting as ${identity.agent ?? "admin"} — manage sign-in` : "Read-only — sign in to write"}
    >
      <KeyRound className="size-3.5" />
      <span className={compact ? "max-w-28 truncate" : undefined}>
        {identity ? `Acting as ${identity.agent ? agentLabel(identity.agent) : "admin"}` : "Read-only"}
      </span>
    </Button>
  );
}

/** Inline prompt shown in write forms when signed out. */
export function SignInPrompt({ action = "write" }: { action?: string }) {
  const { signedIn, openSignIn } = useWriteAuth();
  if (signedIn) return null;
  return (
    <p className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
      <span>You are read-only. Sign in once to {action} — no token boxes in every form.</span>
      <Button size="sm" variant="outline" onClick={openSignIn}>
        Sign in to write
      </Button>
    </p>
  );
}
