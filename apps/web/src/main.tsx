import { VisualEffects } from "@/components/visual-effects";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "next-themes";
import { App } from "@/App";
import { ThemePreferencesProvider } from "@/components/theme-preferences-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import "@/index.css";
import "@/components/react-bits/effects.css";
import "@/motion.css";

// Decorative/toast layers load after first paint (PRJ-759 entry trim).
const ClickSpark = lazy(() =>
  import("@/components/react-bits").then((module) => ({ default: module.ClickSpark })));
const Toaster = lazy(() =>
  import("@/components/ui/sonner").then((module) => ({ default: module.Toaster })));

// Stale lazy chunk after a deploy: reload once, never loop (PRJ-758).
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  const key = "pm-chunk-reload";
  if (sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, "1");
  window.location.reload();
});

const root = document.getElementById("root");
if (!root) throw new Error("Missing root");

createRoot(root).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem storageKey="pm-theme">
      <ThemePreferencesProvider>
        <TooltipProvider>
          <VisualEffects>
            <App />
            <Suspense fallback={null}>
              <ClickSpark />
              <Toaster />
            </Suspense>
          </VisualEffects>
        </TooltipProvider>
      </ThemePreferencesProvider>
    </ThemeProvider>
  </StrictMode>,
);
