import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { AccountSummary } from "@pm/core";
import { apiCache } from "@/lib/api-cache";

/** Fired by the API layer when a request comes back 401 "sign in required". */
export const SIGNED_OUT_EVENT = "pm:signed-out";

export type SessionState =
  | { status: "loading" }
  /** Sign-in is switched off on this installation: the site is open as before. */
  | { status: "disabled" }
  | { status: "signed-out" }
  | { status: "no-account"; user: SessionUser }
  | {
      status: "signed-in";
      user: SessionUser;
      account: AccountSummary;
      accounts: AccountSummary[];
      siteAdmin: boolean;
    };

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

interface SessionContextValue {
  session: SessionState;
  reload: () => Promise<void>;
  signOut: (everywhere?: boolean) => Promise<void>;
  switchAccount: (account: string) => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

async function post(path: string, body: unknown = {}): Promise<Response> {
  return fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function loadSession(): Promise<SessionState> {
  try {
    const response = await fetch("/api/auth/me", { headers: { accept: "application/json" } });
    if (response.status === 401) return { status: "signed-out" };
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !body) return { status: "signed-out" };
    if (body.enabled === false) return { status: "disabled" };
    const user = body.user as SessionUser;
    if (!body.account) return { status: "no-account", user };
    return {
      status: "signed-in",
      user,
      account: body.account as AccountSummary,
      accounts: (body.accounts as AccountSummary[]) ?? [],
      siteAdmin: body.siteAdmin === true,
    };
  } catch {
    // Offline or the Worker is unreachable: treat as signed out rather than open.
    return { status: "signed-out" };
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionState>({ status: "loading" });

  const reload = useCallback(async () => {
    setSession(await loadSession());
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const onSignedOut = () => {
      apiCache.reset();
      setSession((current) => (current.status === "disabled" ? current : { status: "signed-out" }));
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, []);

  const signOut = useCallback(async (everywhere = false) => {
    const response = await post(everywhere ? "/api/auth/logout-all" : "/api/auth/logout");
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? "Could not sign out. Try again.");
    }
    apiCache.reset();
    setSession({ status: "signed-out" });
  }, []);

  const switchAccount = useCallback(
    async (account: string) => {
      const response = await post("/api/auth/switch", { account });
      if (!response.ok) throw new Error("Could not switch account");
      apiCache.invalidateAll();
      await reload();
    },
    [reload],
  );

  const value = useMemo(() => ({ session, reload, signOut, switchAccount }), [session, reload, signOut, switchAccount]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession outside SessionProvider");
  return value;
}
