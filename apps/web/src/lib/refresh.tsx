import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

interface RefreshApi {
  nonce: number;
  refreshing: boolean;
  refresh: () => void;
  track: () => () => void;
}

const RefreshContext = createContext<RefreshApi>({
  nonce: 0,
  refreshing: false,
  refresh: () => undefined,
  track: () => () => undefined,
});

export function RefreshProvider({ children }: { children: ReactNode }) {
  const [nonce, setNonce] = useState(0);
  const [inflight, setInflight] = useState(0);
  const nonceRef = useRef(0);
  nonceRef.current = nonce;

  const track = useCallback(() => {
    const fromRefresh = nonceRef.current > 0;
    if (fromRefresh) setInflight((count) => count + 1);
    let settled = false;
    return () => {
      if (!fromRefresh || settled) return;
      settled = true;
      setInflight((count) => Math.max(0, count - 1));
    };
  }, []);

  const refresh = useCallback(() => {
    setNonce((current) => current + 1);
  }, []);

  return (
    <RefreshContext.Provider value={{ nonce, refreshing: inflight > 0, refresh, track }}>
      {children}
    </RefreshContext.Provider>
  );
}

export function useRefresh() {
  return useContext(RefreshContext);
}
