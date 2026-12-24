/**
 * Canonical staged 1024 policy definitions, from pg_get_expr on PostgreSQL.
 * Only these seven restrictive PUBLIC policies may accompany the existing
 * account policy. Whitespace in pg_get_expr is folded, not the SQL itself.
 * Changes to the migration or a later reviewed space policy require updating
 * this explicit contract and the restricted-role drift tests together.
 */
export const SPACE_POLICY_CONTRACT = [
  { table_name: "projects", qual: "((CURRENT_USER <> 'pm_space_app'::name) OR pm_space_project_allowed(account_id, id, false))", check_expr: null },
  { table_name: "issues", qual: "((CURRENT_USER <> 'pm_space_app'::name) OR pm_space_issue_allowed(account_id, id, false))", check_expr: "((CURRENT_USER <> 'pm_space_app'::name) OR pm_space_issue_allowed(account_id, id, true))" },
  { table_name: "native_tickets", qual: "((CURRENT_USER <> 'pm_space_app'::name) OR ((origin = 'api'::text) AND (origin_repo IS NULL) AND (origin_number IS NULL) AND (origin_id IS NULL) AND (origin_identifier IS NULL) AND (origin_url IS NULL) AND (deleted_at IS NULL) AND (archived_at IS NULL) AND pm_space_issue_allowed(account_id, issue_id, false)))", check_expr: "((CURRENT_USER <> 'pm_space_app'::name) OR pm_space_issue_allowed(account_id, issue_id, true))" },
  { table_name: "account_spaces", qual: "((CURRENT_USER <> 'pm_space_app'::name) OR ((id = (NULLIF(current_setting('app.space_id'::text, true), ''::text))::uuid) AND (archived_at IS NULL) AND (EXISTS ( SELECT 1 FROM space_memberships m WHERE ((m.account_id = account_spaces.account_id) AND (m.space_id = account_spaces.id) AND (m.user_id = NULLIF(current_setting('app.space_user'::text, true), ''::text)))))))", check_expr: null },
  { table_name: "space_memberships", qual: "((CURRENT_USER <> 'pm_space_app'::name) OR ((space_id = (NULLIF(current_setting('app.space_id'::text, true), ''::text))::uuid) AND (user_id = NULLIF(current_setting('app.space_user'::text, true), ''::text))))", check_expr: null },
  { table_name: "space_project_assignments", qual: "((CURRENT_USER <> 'pm_space_app'::name) OR pm_space_project_allowed(account_id, project_id, false))", check_expr: null },
  { table_name: "issue_events", qual: null, check_expr: "((CURRENT_USER <> 'pm_space_app'::name) OR pm_space_issue_allowed(account_id, issue_id, true))" },
] as const;

/** The policy predicates delegate to these narrow security-definer helpers.
 * Checking the policy text alone is insufficient when its function has been
 * replaced. md5 here is a catalog drift checksum (not authentication or a
 * cryptographic trust boundary); normalized LF body text is from migration
 * 1024. Exact signatures, return type, volatility, fixed search path,
 * ownership and PUBLIC EXECUTE denial are checked separately. */
export const SPACE_FUNCTION_CONTRACT = [
  { signature: "public.pm_space_project_allowed(uuid,text,boolean)", body_md5: "610e35808c3067f22c163784ae484076", volatility: "s", language: "sql", defaults: 1, account_exec: true },
  { signature: "public.pm_space_issue_allowed(uuid,text,boolean)", body_md5: "f53ea3109f8bdeb7f5905651f348cb8a", volatility: "s", language: "sql", defaults: 1, account_exec: true },
  { signature: "public.pm_space_ticket_rename_safe(uuid,text,text,text)", body_md5: "140d0eb565bb42c736bdd00951d935b5", volatility: "s", language: "sql", defaults: 0, account_exec: false },
  { signature: "public.pm_space_lock_project(uuid,text)", body_md5: "7315cd0b476a0d6f7de4d39b35ca480f", volatility: "v", language: "sql", defaults: 0, account_exec: false },
  { signature: "public.pm_space_log_rename(uuid,text,text,text,text,uuid,text)", body_md5: "03ad0baab62336deb91bed616ff27bd4", volatility: "v", language: "plpgsql", defaults: 0, account_exec: false },
] as const;
