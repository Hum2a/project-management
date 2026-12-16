import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { PageSkeleton } from "@/components/states";
import { useSession } from "@/lib/session";

/**
 * Every app page sits behind this: signed-out visitors go to /login and come
 * back to where they were heading. With sign-in switched off the site is open
 * exactly as before.
 */
export function RequireSession({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const location = useLocation();
  if (session.status === "loading") return <PageSkeleton />;
  if (session.status === "disabled" || session.status === "signed-in") return <>{children}</>;
  const here = location.pathname + location.search + location.hash;
  const next = here === "/" ? "" : `?next=${encodeURIComponent(here)}`;
  return <Navigate to={`/login${next}`} replace />;
}
