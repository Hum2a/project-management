-- Copyable agent board tokens: keep the SHA-256 hash for auth, and store
-- AES-256-GCM ciphertext so the signed-in account owner can copy a token
-- later. Legacy hash-only rows stay valid; they become copyable after a
-- rotate or a backfill. Safe to re-run.

ALTER TABLE agent_board_tokens ADD COLUMN IF NOT EXISTS label text;
ALTER TABLE agent_board_tokens ADD COLUMN IF NOT EXISTS token_ciphertext text;
ALTER TABLE agent_board_tokens ADD COLUMN IF NOT EXISTS token_iv text;
ALTER TABLE agent_board_tokens ADD COLUMN IF NOT EXISTS token_enc_version smallint;
