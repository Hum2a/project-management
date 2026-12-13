export type SearchMode = "empty" | "prefix" | "fulltext";

const HEADLINE = "StartSel=«,StopSel=»,MaxFragments=2,MinWords=4,MaxWords=18";

export function classifySearch(raw: string): { mode: SearchMode; text: string } {
  const text = raw.trim().replace(/\s+/g, " ").slice(0, 200);
  if (text.length < 2) return { mode: "empty", text };
  const words = text.split(" ").filter((word) => /[\p{L}\p{N}]{3,}/u.test(word));
  return { mode: words.length === 0 ? "prefix" : "fulltext", text };
}

export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export function headlineOptions(): string {
  return HEADLINE;
}

export interface MarkPart {
  text: string;
  mark: boolean;
}

/** Split a ts_headline snippet that uses « » markers into plain runs. */
export function splitMarks(value: string | null | undefined): MarkPart[] {
  if (!value) return [];
  const parts: MarkPart[] = [];
  const pattern = /«([^»]*)»/g;
  let cursor = 0;
  for (const match of value.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) parts.push({ text: value.slice(cursor, index), mark: false });
    parts.push({ text: match[1] ?? "", mark: true });
    cursor = index + match[0].length;
  }
  if (cursor < value.length) parts.push({ text: value.slice(cursor), mark: false });
  if (parts.length === 0) parts.push({ text: value, mark: false });
  return parts;
}
