-- Outbound webhooks for Projects events (PRJ-602). Additive only, safe to re-run.
--
-- Stores per-account outbound webhook subscriptions and delivery logs.
-- Account isolation follows 1000_accounts.sql / 1001_categories.sql:
-- account_id defaults from the per-transaction `app.account` setting and RLS
-- scopes every row. The Worker connects as `pm_app` (no BYPASSRLS).

CREATE TABLE IF NOT EXISTS outbound_webhooks (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  url text NOT NULL CHECK (length(url) BETWEEN 8 AND 2048),
  events text[] NOT NULL DEFAULT ARRAY[]::text[],
  secret text NOT NULL,
  secret_hash text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_by text,
  rate_limit_per_min integer NOT NULL DEFAULT 60 CHECK (rate_limit_per_min BETWEEN 1 AND 600),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_delivered_at timestamptz,
  last_status integer,
  failure_count integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  PRIMARY KEY (account_id, id)
);

CREATE INDEX IF NOT EXISTS outbound_webhooks_account_enabled_idx
  ON outbound_webhooks (account_id, enabled, created_at DESC);

CREATE TABLE IF NOT EXISTS outbound_webhook_deliveries (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  webhook_id text NOT NULL,
  event_type text NOT NULL,
  event_id text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'delivered', 'retrying', 'failed', 'rate_limited')),
  http_status integer,
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 10),
  next_retry_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  PRIMARY KEY (account_id, id)
);

CREATE INDEX IF NOT EXISTS outbound_webhook_deliveries_webhook_idx
  ON outbound_webhook_deliveries (account_id, webhook_id, created_at DESC);

CREATE INDEX IF NOT EXISTS outbound_webhook_deliveries_retry_idx
  ON outbound_webhook_deliveries (account_id, status, next_retry_at)
  WHERE status IN ('pending', 'retrying');

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['outbound_webhooks', 'outbound_webhook_deliveries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY account_isolation ON %I '
      'USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) '
      'WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON outbound_webhooks, outbound_webhook_deliveries TO pm_app';
  END IF;
END $$;
