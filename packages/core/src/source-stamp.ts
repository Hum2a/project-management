import { linearDisplayId } from "./ids.ts";
import type { ChangeSet } from "./types.ts";

const LINEAR = { sourceId: "linear", sourceKind: "linear" };

/** Which Linear workspace a changeset belongs to. Omit it for the original workspace. */
export interface LinearSourceStamp {
  sourceId: string;
  slug: string;
}

interface Stamped {
  sourceId?: string | null;
  sourceKind?: string | null;
  externalId?: string | null;
  id?: string;
}

/** Fill source columns on a Linear changeset without overwriting an explicit source. */
export function stampLinearSource(change: ChangeSet, workspace?: LinearSourceStamp | null): ChangeSet {
  const sourceId = workspace?.sourceId ?? LINEAR.sourceId;
  const force = Boolean(workspace?.slug);
  const fill = (row: Stamped, externalId?: string | null) => {
    if (force) {
      row.sourceId = sourceId;
      row.sourceKind = LINEAR.sourceKind;
    } else {
      row.sourceId ??= sourceId;
      row.sourceKind ??= LINEAR.sourceKind;
    }
    if (externalId !== undefined) row.externalId ??= externalId;
  };
  for (const team of change.teams) fill(team, team.id);
  for (const user of change.users) fill(user, user.id);
  for (const project of change.projects) fill(project, project.id);
  for (const label of change.labels) fill(label, label.id);
  for (const issue of change.issues) {
    fill(issue, issue.id);
    if (workspace?.slug) issue.displayId = linearDisplayId(issue.identifier ?? issue.id, workspace.slug);
    else issue.displayId ??= linearDisplayId(issue.identifier ?? issue.id);
    issue.kind ??= "issue";
    if (issue.countsInStats == null) issue.countsInStats = true;
  }
  for (const comment of change.comments) fill(comment, comment.id);
  for (const event of change.events) {
    fill(event);
    event.raw ??= event.payload;
  }
  return change;
}
