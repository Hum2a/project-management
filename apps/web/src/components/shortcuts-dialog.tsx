import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export const SHORTCUT_GROUPS = [
  {
    title: "Global",
    rows: [
      { keys: ["⌘", "K"], label: "Open command palette" },
      { keys: ["?"], label: "Keyboard shortcuts" },
      { keys: ["/"], label: "Focus issue search (Issues page)" },
    ],
  },
  {
    title: "Issues list",
    rows: [
      { keys: ["j", "↓"], label: "Move selection down" },
      { keys: ["k", "↑"], label: "Move selection up" },
      { keys: ["Enter"], label: "Open selected issue" },
      { keys: ["Space"], label: "Peek selected issue" },
    ],
  },
  {
    title: "Your desk",
    rows: [
      { keys: ["j", "k"], label: "Next / previous decision card" },
      { keys: ["d"], label: "Done (selected card)" },
      { keys: ["a"], label: "Approve (selected card)" },
      { keys: ["u"], label: "Unblock (selected card)" },
      { keys: ["/"], label: "Search decisions and updates" },
    ],
  },
  {
    title: "Go to",
    rows: [
      { keys: ["g", "o"], label: "Overview" },
      { keys: ["g", "a"], label: "Agents" },
      { keys: ["g", "p"], label: "Projects" },
      { keys: ["g", "f"], label: "Flow" },
      { keys: ["g", "t"], label: "Activity" },
      { keys: ["g", "i"], label: "Issues" },
    ],
  },
];

function KeyCap({ children }: { children: string }) {
  return (
    <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
      {children}
    </kbd>
  );
}

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Shortcuts are disabled while typing in a field. On Windows and Linux, use Ctrl instead of ⌘.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-5">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} aria-labelledby={`shortcut-group-${group.title}`}>
              <h2 id={`shortcut-group-${group.title}`} className="mb-2 text-sm font-medium text-muted-foreground">
                {group.title}
              </h2>
              <ul className="flex flex-col gap-2">
                {group.rows.map((row) => (
                  <li key={row.label} className="flex items-center justify-between gap-4 text-sm">
                    <span>{row.label}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {row.keys.map((key, index) => (
                        <KeyCap key={`${row.label}-${index}`}>{key}</KeyCap>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}