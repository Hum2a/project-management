import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { readPageEffectsEnabled } from "@/lib/theme-preferences";

const Effects = createContext(false);
export const useVisualEffects = () => useContext(Effects);

/** Share one media query and one preference observer across the whole icon set. */
export function VisualEffects({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const [enabled, setEnabled] = useState(readPageEffectsEnabled);
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setEnabled(root.dataset.pageEffects !== "off");
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["data-page-effects"] });
    sync();
    return () => observer.disconnect();
  }, []);
  return (
    <Effects.Provider value={enabled && !reduced}>
      <MotionConfig reducedMotion={enabled ? "user" : "always"}>{children}</MotionConfig>
    </Effects.Provider>
  );
}
