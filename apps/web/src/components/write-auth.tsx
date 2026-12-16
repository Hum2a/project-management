import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
  TICKET_AGENTS,
  agentWriteHeaders,
  storedAgentKey,
  storedAgentToken,
  storeAgentAuth,
} from "@/lib/agent-auth";
import { agentLabel } from "@/lib/agents";

/**
 * Shared write sign-in (board token, or GitHub token + agent key), stored
 * for the session only. Used by Needs Humza replies and bulk triage so one
 * token unlocks both, matching the native-ticket editor.
 */
export function useWriteAuth(defaultAgent = "humza") {
  const [token, setToken] = useState(storedAgentToken());
  const [agentKey, setAgentKey] = useState(storedAgentKey() || defaultAgent);
  const headers = () => {
    storeAgentAuth(token.trim(), agentKey.trim());
    return agentWriteHeaders(token.trim(), agentKey.trim());
  };
  return { token, setToken, agentKey, setAgentKey, headers, signedIn: token.trim().length > 0 };
}

export type WriteAuth = ReturnType<typeof useWriteAuth>;

export function WriteAuthFields({ auth, idPrefix }: { auth: WriteAuth; idPrefix: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        id={`${idPrefix}-token`}
        aria-label="Write token"
        placeholder="Board or GitHub token (session only)"
        type="password"
        autoComplete="off"
        className="min-w-52 flex-1 sm:max-w-72"
        value={auth.token}
        onChange={(event) => auth.setToken(event.target.value)}
      />
      <select
        aria-label="Acting as"
        value={auth.agentKey}
        onChange={(event) => auth.setAgentKey(event.target.value)}
      >
        {TICKET_AGENTS.map((key) => (
          <option key={key} value={key}>
            {agentLabel(key)}
          </option>
        ))}
      </select>
    </div>
  );
}
