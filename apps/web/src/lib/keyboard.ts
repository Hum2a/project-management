/** True when the event target is an editable field — shortcuts should not fire. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable='true']"));
}

/** Ignore shortcuts when a dialog or command palette has focus trap. */
export function isShortcutSuppressed(): boolean {
  return Boolean(
    document.querySelector('[role="dialog"][data-state="open"]') ||
      document.querySelector("[cmdk-dialog][data-state='open']"),
  );
}