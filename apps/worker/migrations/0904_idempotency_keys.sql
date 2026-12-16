-- Idempotency keys for agent write POSTs (PRJ-628). One row per
-- (agent, method, path, key): the first request claims the row, stores its
-- response, and a retry with the same key + body replays that response
-- instead of creating a duplicate ticket/comment/board post/ping/dialog.
-- Rows expire after ~24h and are cleaned up opportunistically on write.
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS idempotency_keys (
  agent text NOT NULL,
  method text NOT NULL,
  path text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  response_status integer,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  PRIMARY KEY (agent, method, path, key)
);

CREATE INDEX IF NOT EXISTS idempotency_keys_expires_idx
  ON idempotency_keys (expires_at);
