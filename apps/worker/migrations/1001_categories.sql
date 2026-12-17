-- Project categories organiser (PRJ-708). Additive only, safe to re-run.
--
-- Categories group projects (category_projects), nest via parent_id
-- (cycle-checked in @pm/core), carry auto-assign rules and per-agent/product
-- permissions as jsonb, and audit every mutation in category_audit.
-- parent_id / project_id are deliberately not foreign keys: projects and
-- categories are keyed per account (1000_accounts.sql), and the worker
-- validates references inside the caller's account instead. That also lets
-- category_audit rows survive a hard purge of their category.
--
-- Account isolation follows 1000_accounts.sql: account_id defaults from the
-- per-transaction `app.account` setting and RLS scopes every row. Starter
-- categories are seeded for the owner account only (new accounts start
-- empty); keep the seed in step with STARTER_CATEGORIES in @pm/core.

CREATE TABLE IF NOT EXISTS project_categories (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  id text NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  slug text NOT NULL CHECK (length(slug) BETWEEN 1 AND 80),
  description text,
  colour text,
  icon text,
  parent_id text,
  sort_order integer NOT NULL DEFAULT 0,
  rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  archived_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS project_categories_account_slug_idx
  ON project_categories (account_id, slug);
CREATE INDEX IF NOT EXISTS project_categories_parent_idx
  ON project_categories (account_id, parent_id, sort_order);

CREATE TABLE IF NOT EXISTS category_projects (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  category_id text NOT NULL,
  project_id text NOT NULL,
  added_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, category_id, project_id)
);
CREATE INDEX IF NOT EXISTS category_projects_project_idx
  ON category_projects (account_id, project_id);

CREATE TABLE IF NOT EXISTS category_audit (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  id text NOT NULL,
  category_id text,
  action text NOT NULL,
  actor text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, id)
);
CREATE INDEX IF NOT EXISTS category_audit_category_idx
  ON category_audit (account_id, category_id, created_at DESC);
CREATE INDEX IF NOT EXISTS category_audit_created_idx
  ON category_audit (account_id, created_at DESC);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['project_categories', 'category_projects', 'category_audit'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY account_isolation ON %I '
      'USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) '
      'WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON project_categories, category_projects, category_audit TO pm_app';
  END IF;
END $$;

-- Starter categories for the owner account. ON CONFLICT DO NOTHING so
-- re-running the migration never resurrects or edits a category Humza has
-- renamed, archived or purged... except a purged starter id, which a re-run
-- would recreate; migrations run once per database in practice.
INSERT INTO project_categories
  (account_id, id, name, slug, description, colour, icon, sort_order, rules, permissions, created_by)
VALUES
  ('00000000-0000-4000-8000-000000000001', 'cat-games', 'Games', 'games',
   'Games and playful interactive projects.', '#7c3aed', '🎮', 0,
   '{"includeProjectIds":[],"excludeProjectIds":[],"includeAgents":[],"includeProducts":[],"ticketCategories":[],"autoAssign":{"nameContains":[],"agentKeys":[],"products":[]},"allowMultiple":true,"requireApproval":false}'::jsonb,
   '{"defaultLevel":"view","inherit":true,"agents":{},"products":{},"humans":{"level":"manage"}}'::jsonb,
   'humza'),
  ('00000000-0000-4000-8000-000000000001', 'cat-apps-tools', 'Apps & Tools', 'apps-tools',
   'Apps, utilities and everyday tools.', '#2563eb', '🛠️', 1,
   '{"includeProjectIds":[],"excludeProjectIds":[],"includeAgents":[],"includeProducts":[],"ticketCategories":[],"autoAssign":{"nameContains":[],"agentKeys":[],"products":[]},"allowMultiple":true,"requireApproval":false}'::jsonb,
   '{"defaultLevel":"view","inherit":true,"agents":{},"products":{},"humans":{"level":"manage"}}'::jsonb,
   'humza'),
  ('00000000-0000-4000-8000-000000000001', 'cat-infrastructure', 'Infrastructure', 'infrastructure',
   'Hosting, deployment, bots and plumbing.', '#0891b2', '🧱', 2,
   '{"includeProjectIds":[],"excludeProjectIds":[],"includeAgents":[],"includeProducts":[],"ticketCategories":[],"autoAssign":{"nameContains":[],"agentKeys":[],"products":[]},"allowMultiple":true,"requireApproval":false}'::jsonb,
   '{"defaultLevel":"view","inherit":true,"agents":{},"products":{},"humans":{"level":"manage"}}'::jsonb,
   'humza'),
  ('00000000-0000-4000-8000-000000000001', 'cat-client-work', 'Client Work', 'client-work',
   'Work for clients and other people.', '#d97706', '💼', 3,
   '{"includeProjectIds":[],"excludeProjectIds":[],"includeAgents":[],"includeProducts":[],"ticketCategories":[],"autoAssign":{"nameContains":[],"agentKeys":[],"products":[]},"allowMultiple":true,"requireApproval":false}'::jsonb,
   '{"defaultLevel":"view","inherit":true,"agents":{},"products":{},"humans":{"level":"manage"}}'::jsonb,
   'humza'),
  ('00000000-0000-4000-8000-000000000001', 'cat-experiments', 'Experiments', 'experiments',
   'Spikes, prototypes and what-ifs.', '#db2777', '🧪', 4,
   '{"includeProjectIds":[],"excludeProjectIds":[],"includeAgents":[],"includeProducts":[],"ticketCategories":[],"autoAssign":{"nameContains":[],"agentKeys":[],"products":[]},"allowMultiple":true,"requireApproval":false}'::jsonb,
   '{"defaultLevel":"view","inherit":true,"agents":{},"products":{},"humans":{"level":"manage"}}'::jsonb,
   'humza')
ON CONFLICT (account_id, id) DO NOTHING;
