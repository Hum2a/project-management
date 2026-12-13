import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { isShortcutSuppressed, isTypingTarget } from "@/lib/keyboard";
import { runFocusIssuesSearch } from "@/lib/shortcut-actions";

function canFocusIssuesSearch(): boolean {
  return typeof window !== "undefined" && window.location.pathname.startsWith("/issues") && !window.location.pathname.match(/^\/issues\/[^/]+$/);
}

const GOTO: Record<string, string> = {
  o: "/",
  a: "/agents",
  p: "/projects",
  f: "/flow",
  t: "/activity",
  i: "/issues",
};

export function useAppShortcuts({
  onOpenCommandPalette,
  onOpenShortcutsHelp,
}: {
  onOpenCommandPalette: () => void;
  onOpenShortcutsHelp: () => void;
}) {
  const navigate = useNavigate();
  const pendingGoto = useRef(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return;
      if (isShortcutSuppressed()) return;

      const key = event.key.toLowerCase();
      const mod = event.metaKey || event.ctrlKey;
      const alt = event.altKey;
      const shift = event.shiftKey;

      if (mod && key === "k") {
        event.preventDefault();
        onOpenCommandPalette();
        return;
      }

      // Only unmodified keys below (except documented modifiers for ⌘K).
      if (mod || alt || shift) return;

      if (key === "?") {
        event.preventDefault();
        onOpenShortcutsHelp();
        return;
      }

      if (key === "/" && canFocusIssuesSearch()) {
        event.preventDefault();
        runFocusIssuesSearch();
        return;
      }

      if (pendingGoto.current) {
        pendingGoto.current = false;
        const to = GOTO[key];
        if (to) {
          event.preventDefault();
          navigate(to);
        }
        return;
      }

      if (key === "g") {
        event.preventDefault();
        pendingGoto.current = true;
        window.setTimeout(() => {
          pendingGoto.current = false;
        }, 1200);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, onOpenCommandPalette, onOpenShortcutsHelp]);
}