import { pushPreference } from "@/lib/preferences-sync";

export const COMMAND_RECENT_KEY = "pm-command-recent";
export const COMMAND_RECENT_EVENT = "pm-command-recent";
const MAX = 8;

export interface CommandRecentItem {
  id: string;
  label: string;
  path: string;
  group: string;
}

export function readCommandRecent(): CommandRecentItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(COMMAND_RECENT_KEY) ?? "[]") as CommandRecentItem[];
    return Array.isArray(parsed) ? parsed.filter((item) => item?.path && item?.label) : [];
  } catch {
    return [];
  }
}

export function pushCommandRecent(item: Omit<CommandRecentItem, "id">) {
  const id = `${item.group}:${item.path}`;
  const next = [{ ...item, id }, ...readCommandRecent().filter((row) => row.id !== id)].slice(0, MAX);
  localStorage.setItem(COMMAND_RECENT_KEY, JSON.stringify(next));
  pushPreference("commandRecent", next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(COMMAND_RECENT_EVENT));
  }
}
