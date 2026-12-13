import { useState } from "react";
import { Link } from "react-router";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { adminHeaders, api, useApi } from "@/lib/api";

interface Notice {
  id: string;
  title: string | null;
  body: string | null;
  href: string | null;
  readAt: string | null;
}

interface Rule {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
}

interface Inbox {
  unread: number;
  notifications: Notice[];
  rules: Rule[];
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const inbox = useApi<Inbox>(`/api/notifications?t=${tick}`);
  const unread = inbox.data?.unread ?? 0;

  async function mark(id: string | null) {
    await api("/api/notifications/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(id ? { id } : {}) });
    setTick((value) => value + 1);
  }

  async function toggle(rule: Rule) {
    await api(`/api/notification-rules/${rule.id}`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ enabled: !rule.enabled }),
    });
    setTick((value) => value + 1);
  }

  return (
    <div className="relative">
      <Button variant="ghost" size="icon" aria-label={unread ? `${unread} unread notifications` : "Notifications"} onClick={() => setOpen((value) => !value)}>
        <Bell className="size-4" />
        {unread > 0 ? <span className="absolute right-1 top-1 size-2 rounded-full bg-primary" /> : null}
      </Button>
      {open ? (
        <div className="absolute right-0 z-30 mt-1 w-80 max-w-[calc(100vw-1.5rem)] rounded-md border bg-popover p-3 text-sm shadow-md">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium">Notifications</span>
            {unread > 0 ? <button type="button" className="text-xs text-primary" onClick={() => void mark(null)}>Mark all read</button> : null}
          </div>
          <ul className="flex max-h-64 flex-col gap-2 overflow-auto">
            {(inbox.data?.notifications ?? []).length === 0 ? <li className="text-muted-foreground">Nothing to notice. Rules are off until you turn one on.</li> : null}
            {(inbox.data?.notifications ?? []).map((item) => (
              <li key={item.id} className={item.readAt ? "text-muted-foreground" : ""}>
                {item.href ? <Link to={item.href} className="font-medium hover:underline" onClick={() => void mark(item.id)}>{item.title}</Link> : <span className="font-medium">{item.title}</span>}
                <p>{item.body}</p>
              </li>
            ))}
          </ul>
          <div className="mt-3 border-t pt-2">
            <p className="mb-1 text-xs text-muted-foreground">Rules stay off until an admin turns one on.</p>
            {(inbox.data?.rules ?? []).map((rule) => (
              <label key={rule.id} className="flex items-center justify-between gap-2 py-1">
                <span>{rule.label}</span>
                <input type="checkbox" checked={rule.enabled} onChange={() => void toggle(rule)} aria-label={rule.label} />
              </label>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
