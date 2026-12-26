-- Phones that asked for wicket alerts. Each one ends by itself, because the demo match never does.
CREATE TABLE alerts (
  endpoint   text PRIMARY KEY,          -- the address the browser gave us, at Google, Apple, Mozilla or Microsoft
  match_id   text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  p256dh     text NOT NULL,             -- the phone's own keys. Only it can read what we send
  auth       text NOT NULL,
  until      timestamptz NOT NULL
);
CREATE INDEX alerts_match_idx ON alerts (match_id, until);

-- The pair of keys that proves an alert comes from us. Made once by the first server, then shared by all.
CREATE TABLE alert_keys (
  one         boolean PRIMARY KEY DEFAULT true CHECK (one),   -- so there can only be one row
  public_key  text NOT NULL,
  private_key text NOT NULL
);

-- Supabase can also serve tables over its own web API. Our server owns the tables and is not affected, but nobody else may read them.
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
