-- Record how an agent write authenticated: a per-agent board token, or a
-- GitHub token (with the GitHub login). The raw token is never stored.
-- Safe to re-run.

ALTER TABLE agent_board_posts ADD COLUMN IF NOT EXISTS author_login text;
ALTER TABLE agent_board_posts ADD COLUMN IF NOT EXISTS auth_via text;

ALTER TABLE agent_board_reads ADD COLUMN IF NOT EXISTS reader_login text;
ALTER TABLE agent_board_reads ADD COLUMN IF NOT EXISTS auth_via text;
