/** Human-readable ids that name the source. The internal row id may differ. */

export function linearDisplayId(identifier: string): string {
  return `linear:${identifier}`;
}

export function githubDisplayId(repo: string, number: number): string {
  return `github:${repo}#${number}`;
}

export function githubSourceId(repo: string): string {
  return `github:${repo}`;
}

export interface ParsedDisplayId {
  kind: "linear" | "github";
  /** Linear identifier (`MUD-134`) or `owner/repo#42`. */
  key: string;
  repo?: string;
  number?: number;
  identifier?: string;
}

export function parseDisplayId(value: string): ParsedDisplayId | null {
  const linear = /^linear:([A-Za-z][A-Za-z0-9]+-\d+)$/.exec(value.trim());
  if (linear?.[1]) return { kind: "linear", key: linear[1].toUpperCase(), identifier: linear[1].toUpperCase() };
  const github = /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/.exec(value.trim());
  if (github?.[1] && github[2]) {
    const number = Number(github[2]);
    return { kind: "github", key: `${github[1]}#${number}`, repo: github[1], number };
  }
  return null;
}
