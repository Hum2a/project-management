import { useLocation } from "react-router";
import { useVisualEffects } from "@/components/visual-effects";
import { Waves } from "@/components/react-bits/waves";

export function PageHeaderEffects() {
  const { pathname } = useLocation();
  const enabled = useVisualEffects();
  if (!enabled) return null;
  const section = pathname.split("/")[1] || "overview";
  const seed = [...section].reduce((value, char) => (value * 31 + char.charCodeAt(0)) & 65535, 0);
  return (
    <div aria-hidden className={"page-header-effect page-header-effect-" + section + " pointer-events-none absolute inset-x-0 top-0 h-48 overflow-hidden"}>
      <div className="bits-squares" />
      <Waves seed={seed} />
    </div>
  );
}
