-- One row per Europe/London calendar day. The row is claimed before Resend is
-- called so overlapping crons cannot deliver the digest twice. status is
-- sending, sent, or failed. A failed row can be claimed again the same night.
-- A sent row cannot.

CREATE TABLE digest_sends (
  date date PRIMARY KEY,
  sent_at timestamptz,
  resend_email_id text,
  status text NOT NULL CHECK (status IN ('sending', 'sent', 'failed'))
);
