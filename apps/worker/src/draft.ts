/** Older rows may have lost the normalized column on a checks-only update. */
export function draftColumn(alias: "i" | "o") {
  return `COALESCE(${alias}.draft, CASE WHEN jsonb_typeof(${alias}.raw->'draft') = 'boolean'
    THEN (${alias}.raw->>'draft')::boolean END)`;
}
