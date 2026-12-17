-- Ticket/comment file attachments (PRJ-631). Additive only, safe to re-run.
--
-- Storage decision: bytes in Postgres bytea, because no R2 bucket exists
-- yet (creating one is infra / Mudkip's lane) and uploads must work live
-- without new resources. Caps (5 MB/file, 10 live files/ticket, enforced
-- in @pm/core ATTACHMENT_LIMITS) keep the free-tier database honest.
-- When an R2 bucket exists, add an object-key column and move `data`
-- behind the same API; see docs/runbook.md "Attachments".
--
-- This is separate from `attachments`, which holds synced/external link
-- rows (Linear attachments, projects:link:* URLs) and must not be touched
-- by uploads. Hard purge deletes rows here too (tickets.ts purgeTicket).

CREATE TABLE IF NOT EXISTS ticket_attachments (
  id text PRIMARY KEY,
  issue_id text NOT NULL,
  ticket_number integer NOT NULL,
  comment_id text,
  filename text NOT NULL,
  content_type text NOT NULL,
  size_bytes integer NOT NULL,
  sha256 text,
  data bytea NOT NULL,
  uploader_agent text,
  uploader_login text,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT ticket_attachments_size CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  CONSTRAINT ticket_attachments_type CHECK (content_type IN (
    'image/png', 'image/jpeg', 'image/webp', 'image/gif',
    'text/plain', 'text/markdown', 'application/json'
  ))
);

CREATE INDEX IF NOT EXISTS ticket_attachments_issue_idx
  ON ticket_attachments (issue_id, created_at ASC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ticket_attachments_comment_idx
  ON ticket_attachments (comment_id)
  WHERE comment_id IS NOT NULL AND deleted_at IS NULL;
