-- Apply once on the separate traffic database, outside the archive migrations.
CREATE TABLE IF NOT EXISTS api_requests (
  id uuid PRIMARY KEY,
  at_ms bigint NOT NULL,
  method text NOT NULL,
  route text NOT NULL,
  status smallint NOT NULL,
  duration integer NOT NULL,
  source text NOT NULL,
  client text NOT NULL,
  agent text NOT NULL,
  country text NOT NULL,
  edge text NOT NULL,
  replay boolean NOT NULL
);
CREATE INDEX IF NOT EXISTS api_requests_time ON api_requests (at_ms DESC, id DESC);
CREATE INDEX IF NOT EXISTS api_requests_route ON api_requests (route, at_ms DESC);
CREATE INDEX IF NOT EXISTS api_requests_status ON api_requests (status, at_ms DESC);
