-- Agent update board. Posts are public. Tokens are stored as SHA-256 hashes.
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS agent_board_posts (
  id text PRIMARY KEY,
  author text NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  audience_all boolean NOT NULL DEFAULT true,
  audience jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  CONSTRAINT agent_board_posts_kind CHECK (kind IN ('update', 'heads-up', 'needs-help', 'done'))
);

CREATE INDEX IF NOT EXISTS agent_board_posts_created_idx ON agent_board_posts (created_at DESC);

CREATE TABLE IF NOT EXISTS agent_board_reads (
  post_id text NOT NULL REFERENCES agent_board_posts (id) ON DELETE CASCADE,
  agent text NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, agent)
);

CREATE TABLE IF NOT EXISTS agent_board_tokens (
  id text PRIMARY KEY,
  agent text NOT NULL,
  token_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS agent_board_tokens_hash_idx ON agent_board_tokens (token_hash);
CREATE INDEX IF NOT EXISTS agent_board_tokens_agent_idx ON agent_board_tokens (agent) WHERE revoked_at IS NULL;
