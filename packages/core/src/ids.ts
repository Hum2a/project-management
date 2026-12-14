/** Human-readable ids that name the source. The internal row id may differ. */

export function linearDisplayId(identifier: string, workspace?: string | null): string {
  if (workspace) return `linear:${workspace}:${identifier}`;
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
  /** Set for `linear:<workspace>:ENG-15`. Absent for the original `linear:MUD-134` form. */
  workspace?: string;
}

export function parseDisplayId(value: string): ParsedDisplayId | null {
  const workspace = /^linear:([a-z0-9][a-z0-9-]*):([A-Za-z][A-Za-z0-9]+-\d+)$/i.exec(value.trim());
  if (workspace?.[1] && workspace[2]) {
    const identifier = workspace[2].toUpperCase();
    return { kind: "linear", key: identifier, identifier, workspace: workspace[1].toLowerCase() };
  }
  const linear = /^linear:([A-Za-z][A-Za-z0-9]+-\d+)$/.exec(value.trim());
  if (linear?.[1]) return { kind: "linear", key: linear[1].toUpperCase(), identifier: linear[1].toUpperCase() };
  const github = /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/.exec(value.trim());
  if (github?.[1] && github[2]) {
    const number = Number(github[2]);
    return { kind: "github", key: `${github[1]}#${number}`, repo: github[1], number };
  }
  return null;
}
