/**
 * Issues URL query helpers (PRJ-1831).
 *
 * The browser layout (list / table / board) is presentation state and lives
 * in `layout=`. The API's `view=` parameter is a sparse fieldset
 * (`view=compact|full`) and never carries a layout value: a layout bookmark
 * must not make `GET /api/issues?view=table|board` return 400.
 *
 * Older bookmarks and saved views used `view=table|board` for the layout.
 * `normalizeIssuesParams` migrates those to `layout=` so they keep opening
 * the intended view and are cleaned up in the address bar.
 */
export type IssuesLayout = "list" | "table" | "board";

function isLayout(value: string | null): value is Exclude<IssuesLayout, "list"> {
  return value === "table" || value === "board";
}

/** Current browser layout, including legacy `view=table|board` bookmarks. */
export function issuesLayoutOf(params: URLSearchParams): IssuesLayout {
  const layout = params.get("layout");
  if (isLayout(layout)) return layout;
  const legacy = params.get("view");
  if (isLayout(legacy)) return legacy;
  return "list";
}

/**
 * Return URL params with legacy layout bookmarks migrated to `layout=`.
 * API field-selection values (`view=compact|full`) and every filter stay put.
 */
export function normalizeIssuesParams(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  const view = next.get("view");
  if (isLayout(view)) {
    next.delete("view");
    if (!isLayout(next.get("layout"))) next.set("layout", view);
  }
  return next;
}

/** Switch layout: writes `layout=` and clears a legacy/conflicting `view=`. */
export function withIssuesLayout(params: URLSearchParams, layout: IssuesLayout): URLSearchParams {
  const next = normalizeIssuesParams(params);
  next.delete("layout");
  if (isLayout(layout)) next.set("layout", layout);
  return next;
}

/**
 * Query sent to GET /api/issues: browser-only layout params are removed while
 * the API sparse fieldset (`view=compact|full`, `fields=`) is preserved.
 */
export function issuesApiQuery(params: URLSearchParams): string {
  const next = new URLSearchParams(params);
  next.delete("layout");
  if (isLayout(next.get("view"))) next.delete("view");
  return next.toString();
}
