import { createContext, useContext } from "react";
import { Button } from "@/components/ui/button";
import { agentWriteHeaders, storedAgentKey, storedAgentToken, type WriteIdentity } from "@/lib/agent-auth";

export interface WriteAuth {
  identity: WriteIdentity | null;
  defaultAgent: string;
  signedIn: boolean;
  headers: () => HeadersInit;
  openSignIn: () => void;
  signOut: () => void;
}

export const WriteAuthContext = createContext<WriteAuth>({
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

/** Inline prompt shown in write forms when signed out. */
export function SignInPrompt({ action = "write" }: { action?: string }) {
  const { signedIn, openSignIn } = useWriteAuth();
  if (signedIn) return null;
  return (
    <p className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
      <span>You are not signed in to write. Sign in once to {action} — no token boxes in every form.</span>
      <Button size="sm" variant="outline" onClick={openSignIn}>
        Sign in to write
      </Button>
    </p>
  );
}
