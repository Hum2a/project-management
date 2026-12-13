import { linearDisplayId } from "./ids.ts";
import type { ChangeSet } from "./types.ts";

const LINEAR = { sourceId: "linear", sourceKind: "linear" };

/** Fill source columns on a Linear changeset without overwriting an explicit source. */
export function stampLinearSource(change: ChangeSet): ChangeSet {
  for (const team of change.teams) {
    team.sourceId ??= LINEAR.sourceId;
    team.sourceKind ??= LINEAR.sourceKind;
    team.externalId ??= team.id;
  }
  for (const user of change.users) {
    user.sourceId ??= LINEAR.sourceId;
    user.sourceKind ??= LINEAR.sourceKind;
    user.externalId ??= user.id;
  }
  for (const project of change.projects) {
    project.sourceId ??= LINEAR.sourceId;
    project.sourceKind ??= LINEAR.sourceKind;
    project.externalId ??= project.id;
  }
  for (const label of change.labels) {
    label.sourceId ??= LINEAR.sourceId;
    label.sourceKind ??= LINEAR.sourceKind;
    label.externalId ??= label.id;
  }
  for (const issue of change.issues) {
    issue.sourceId ??= LINEAR.sourceId;
    issue.sourceKind ??= LINEAR.sourceKind;
    issue.externalId ??= issue.id;
    issue.displayId ??= linearDisplayId(issue.identifier ?? issue.id);
    issue.kind ??= "issue";
    if (issue.countsInStats == null) issue.countsInStats = true;
  }
  for (const comment of change.comments) {
    comment.sourceId ??= LINEAR.sourceId;
    comment.sourceKind ??= LINEAR.sourceKind;
    comment.externalId ??= comment.id;
  }
  for (const event of change.events) {
    event.sourceId ??= LINEAR.sourceId;
    event.sourceKind ??= LINEAR.sourceKind;
    event.raw ??= event.payload;
  }
  return change;
}
