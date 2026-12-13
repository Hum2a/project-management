const KEY = "pm-command-recent";
const MAX = 8;

export interface CommandRecentItem {
  id: string;
  label: string;
  path: string;
  group: string;
}

export function readCommandRecent(): CommandRecentItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "[]") as CommandRecentItem[];
    return Array.isArray(parsed) ? parsed.filter((item) => item?.path && item?.label) : [];
  } catch {
    return [];
  }
}

export function pushCommandRecent(item: Omit<CommandRecentItem, "id">) {
  const id = `${item.group}:${item.path}`;
  const next = [{ ...item, id }, ...readCommandRecent().filter((row) => row.id !== id)].slice(0, MAX);
  localStorage.setItem(KEY, JSON.stringify(next));
}