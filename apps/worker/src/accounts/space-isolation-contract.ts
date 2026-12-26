/**
 * Canonical staged 1024 policy definitions, from pg_get_expr on PostgreSQL.
 * Only these nine restrictive PUBLIC policies may accompany the existing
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
  { table_name: "issue_relations", qual: "((CURRENT_USER <> 'pm_space_app'::name) OR (((raw -> 'native'::text) = 'true'::jsonb) AND pm_space_issue_allowed(account_id, issue_id, false) AND pm_space_issue_allowed(account_id, related_issue_id, false)))", check_expr: "(CURRENT_USER <> 'pm_space_app'::name)" },
  { table_name: "comments", qual: "((CURRENT_USER <> 'pm_space_app'::name) OR pm_space_issue_allowed(account_id, issue_id, false))", check_expr: "((CURRENT_USER <> 'pm_space_app'::name) OR pm_space_issue_allowed(account_id, issue_id, true))" },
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

/** Reviewed 1025 service boundary: only the account connection may resolve
 * a verifier hash; the service role may execute its two fixed projections.
 * No direct table grants or human-role entry. */
export const SPACE_SERVICE_FUNCTION_CONTRACT = [
  { signature: "public.account_for_space_service_token(text)", body_md5: "5353ca7339e7741092ad0a1070e61248", return_type: "record", returns_set: true,
    all_types: "{25,2950,2950,2950,2950}", modes: "{i,t,t,t,t}", names: "{p_hash,account_id,space_id,credential_id,principal_id}", account_exec: true, service_exec: false },
  { signature: "public.pm_space_service_context_allowed(uuid,uuid,uuid)", body_md5: "cab2079e5a8f09a561706429a04ada91", return_type: "boolean", returns_set: false,
    all_types: null, modes: null, names: "{row_account,row_space,row_credential}", account_exec: false, service_exec: false },
  { signature: "public.pm_space_service_project_rows(uuid,uuid,uuid,integer,integer)", body_md5: "7c0762f8a5c1dba7ec6e365fed392771", return_type: "record", returns_set: true,
    all_types: "{2950,2950,2950,23,23,2950,25,25,25,701,1184}", modes: "{i,i,i,i,i,t,t,t,t,t,t}", names: "{row_account,row_space,row_credential,row_limit,row_offset,visible_space,id,name,state,progress,updated_at}", account_exec: false, service_exec: true },
  { signature: "public.pm_space_service_ticket_rows(uuid,uuid,uuid,text,integer,integer)", body_md5: "a25bc0c715980a06850d2d92c021ee65", return_type: "record", returns_set: true,
    all_types: "{2950,2950,2950,25,23,23,25,25,25,25,1184}", modes: "{i,i,i,i,i,i,t,t,t,t,t}", names: "{row_account,row_space,row_credential,row_project,row_limit,row_offset,visible_project,identifier,title,status,updated_at}", account_exec: false, service_exec: true },
] as const;

/** 1026 owner-only fixed-dispatch lifecycle. This function alone may write
 * verifier rows; no service or human restricted role receives EXECUTE. */
export const SPACE_MANAGEMENT_CONTRACT = {
  signature: "public.pm_space_manage_service(uuid,uuid,text,text,uuid,text,text,text,integer,integer)",
  body_md5: "856ee1befdde05a75fbbd3dee26c2fa6",
} as const;

/** 1027 official plugin store and independent scope functions. No change to
 * the legacy service-role surface or its existing checksums. */
export const SPACE_PLUGIN_FUNCTION_CONTRACT=[
  {signature:"public.pm_space_plugin_retire_binding()",body_md5:"ea9a9843c3325175b9edcb66198e94e5",language:"plpgsql",volatility:"v",return_type:"trigger",returns_set:false,all_types:null,modes:null,names:null,account_exec:false,reader_exec:false},
  {signature:"public.account_for_space_plugin_key(text,text)",body_md5:"755e23991d25ac095a7e2dc6f5cda373",language:"sql",volatility:"s",return_type:"record",returns_set:true,all_types:"{25,25,2950,2950,2950,25}",modes:"{i,i,t,t,t,t}",names:"{p_key_id,p_reference,account_id,space_id,principal_id,plugin_key_id}",account_exec:true,reader_exec:false},
  {signature:"public.pm_space_plugin_context_allowed(uuid,uuid,text)",body_md5:"ae598ccd6729b8be871900018c884b70",language:"sql",volatility:"s",return_type:"boolean",returns_set:false,all_types:null,modes:null,names:"{row_account,row_space,row_key}",account_exec:false,reader_exec:false},
  {signature:"public.pm_space_plugin_project_rows(uuid,uuid,text,integer,integer)",body_md5:"fdc2e75ac74485ad982c9eaa16fe3385",language:"sql",volatility:"s",return_type:"record",returns_set:true,all_types:"{2950,2950,25,23,23,2950,25,25,25,701,1184}",modes:"{i,i,i,i,i,t,t,t,t,t,t}",names:"{row_account,row_space,row_key,row_limit,row_offset,visible_space,id,name,state,progress,updated_at}",account_exec:false,reader_exec:true},
  {signature:"public.pm_space_plugin_ticket_rows(uuid,uuid,text,text,integer,integer)",body_md5:"ee5032619fb2987d7eb4a216795ecf1a",language:"sql",volatility:"s",return_type:"record",returns_set:true,all_types:"{2950,2950,25,25,23,23,25,25,25,25,1184}",modes:"{i,i,i,i,i,i,t,t,t,t,t}",names:"{row_account,row_space,row_key,row_project,row_limit,row_offset,visible_project,identifier,title,status,updated_at}",account_exec:false,reader_exec:true},
] as const;

// The isolated plugin instance deliberately has no Better Auth browser
// tables. Check the pinned verifier-only schema exactly instead.
export const SPACE_PLUGIN_COLUMNS = [
  ["id","text",true],["configId","text",true],["name","text",false],["start","text",false],
  ["referenceId","text",true],["prefix","text",true],["key","text",true],["refillInterval","integer",false],
  ["refillAmount","integer",false],["lastRefillAt","timestamp with time zone",false],
  ["enabled","boolean",true],["rateLimitEnabled","boolean",true],["rateLimitTimeWindow","integer",true],
  ["rateLimitMax","integer",true],["requestCount","integer",true],["remaining","integer",false],
  ["lastRequest","timestamp with time zone",false],["expiresAt","timestamp with time zone",true],
  ["createdAt","timestamp with time zone",true],["updatedAt","timestamp with time zone",true],
  ["permissions","text",true],["metadata","text",false],
].map(([name,type,required])=>({name,type,required}));
export const SPACE_PLUGIN_CONSTRAINTS=[
  'CHECK ("rateLimitEnabled")',
  `CHECK (("configId" = 'private-space-runtime'::text))`,
  'CHECK (("lastRefillAt" IS NULL))',
  'CHECK (("rateLimitTimeWindow" = 60000))',
  'CHECK (("refillAmount" IS NULL))',
  'CHECK (("refillInterval" IS NULL))',
  'CHECK (("requestCount" >= 0))',
  `CHECK ((("expiresAt" > "createdAt") AND ("expiresAt" <= ("createdAt" + '90 days'::interval))))`,
  'CHECK ((("rateLimitMax" >= 1) AND ("rateLimitMax" <= 60)))',
  `CHECK (((permissions)::jsonb = '{"space": ["read"]}'::jsonb))`,
  "CHECK ((key ~ '^[A-Za-z0-9_-]{43}$'::text))",
    "CHECK (((metadata IS NULL) OR (metadata = 'null'::text)))",
  "CHECK ((prefix = 'pm_space_service_plugin_'::text))",
  'CHECK ((remaining IS NULL))',
  'PRIMARY KEY (id)',
  'UNIQUE (key)',
] as const;

export const SPACE_PLUGIN_LIFECYCLE_FUNCTION_CONTRACT=[
  {signature:"public.pm_space_plugin_owner_email(uuid,text,text)",body_md5:"efe04bd4888976a634f25d62a0b4042c",language:"sql",volatility:"s",return_type:"text",names:"{p_account,p_user,p_session}",account_exec:false,issuer_exec:false},
  {signature:"public.pm_space_plugin_issuer_row_allowed(text,text)",body_md5:"c4fedcd6f4b7b3a967c9895218dbd918",language:"sql",volatility:"s",return_type:"boolean",names:"{row_id,row_reference}",account_exec:false,issuer_exec:true},
  {signature:"public.pm_space_plugin_bind_issued_key()",body_md5:"a6c63d29d03770e6f1750581d31c6b77",language:"plpgsql",volatility:"v",return_type:"trigger",names:null,account_exec:false,issuer_exec:false},
  {signature:"public.pm_space_plugin_owner_manage(uuid,uuid,text,text,text,text,integer)",body_md5:"401da0942de90b63fdfd123b354d99db",language:"plpgsql",volatility:"v",return_type:"jsonb",names:"{p_account,p_space,p_actor,p_session,p_action,p_key,p_offset}",account_exec:true,issuer_exec:false},
];
