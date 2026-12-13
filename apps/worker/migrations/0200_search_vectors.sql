-- Full-text search columns. Generated so they stay in sync with the source text.
-- Safe to re-run: each column and index is created only when missing.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'issues' AND column_name = 'search_vector'
  ) THEN
    ALTER TABLE issues ADD COLUMN search_vector tsvector
      GENERATED ALWAYS AS (
        to_tsvector(
          'english',
          coalesce(identifier, '') || ' ' || coalesce(title, '') || ' ' || coalesce(description, '')
        )
      ) STORED;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'comments' AND column_name = 'search_vector'
  ) THEN
    ALTER TABLE comments ADD COLUMN search_vector tsvector
      GENERATED ALWAYS AS (to_tsvector('english', coalesce(body, ''))) STORED;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'documents' AND column_name = 'search_vector'
  ) THEN
    ALTER TABLE documents ADD COLUMN search_vector tsvector
      GENERATED ALWAYS AS (
        to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content, ''))
      ) STORED;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS issues_search_vector_idx ON issues USING gin (search_vector);
CREATE INDEX IF NOT EXISTS comments_search_vector_idx ON comments USING gin (search_vector);
CREATE INDEX IF NOT EXISTS documents_search_vector_idx ON documents USING gin (search_vector);
