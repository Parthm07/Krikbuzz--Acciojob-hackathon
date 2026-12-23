CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  name          text NOT NULL,
  password_hash text,          -- null for people who only use Google
  google_sub    text UNIQUE,   -- Google's permanent id for the account
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL)
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE matches (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  team_a     text NOT NULL,
  team_b     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One row per delivery. seq never resets. The demo match loops forever, so run counts the replays.
CREATE TABLE balls (
  match_id     text NOT NULL REFERENCES matches (id),
  seq          integer NOT NULL CHECK (seq > 0),
  run          integer NOT NULL CHECK (run > 0),
  innings      smallint NOT NULL CHECK (innings IN (1, 2)),
  over         smallint NOT NULL CHECK (over BETWEEN 1 AND 20),   -- 1-based
  ball         smallint NOT NULL CHECK (ball BETWEEN 1 AND 6),    -- a wide or no-ball shares the number of the legal ball that follows
  batting_team text NOT NULL,
  bowling_team text NOT NULL,
  striker      text NOT NULL,
  non_striker  text NOT NULL,
  bowler       text NOT NULL,
  runs_bat     smallint NOT NULL CHECK (runs_bat BETWEEN 0 AND 6),
  extras       smallint NOT NULL DEFAULT 0 CHECK (extras >= 0),
  extra_type   text CHECK (extra_type IN ('wide', 'no_ball')),
  is_legal     boolean GENERATED ALWAYS AS (extra_type IS NULL) STORED,
  wicket       text,           -- how the batter got out
  player_out   text,
  total_runs   smallint NOT NULL,   -- innings score after this ball
  total_wickets smallint NOT NULL CHECK (total_wickets BETWEEN 0 AND 10),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq),
  CHECK ((extra_type IS NULL) = (extras = 0)),
  CHECK ((wicket IS NULL) = (player_out IS NULL))
);
CREATE INDEX balls_run_idx ON balls (match_id, run, innings, over);

-- Separate from balls so that slow commentary can never delay a ball.
CREATE TABLE commentary (
  match_id   text NOT NULL,
  seq        integer NOT NULL,
  text       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq),
  FOREIGN KEY (match_id, seq) REFERENCES balls (match_id, seq) ON DELETE CASCADE
);

CREATE TABLE predictions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  match_id   text NOT NULL REFERENCES matches (id),
  run        integer NOT NULL CHECK (run > 0),
  innings    smallint NOT NULL CHECK (innings IN (1, 2)),
  over       smallint NOT NULL CHECK (over BETWEEN 1 AND 20),
  bucket     text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points     smallint CHECK (points IN (0, 3, 10)),   -- null until the over ends
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, run, innings, over, user_id)      -- one prediction per fan per over
);
CREATE INDEX predictions_user_idx ON predictions (user_id, match_id);

CREATE TABLE chat_messages (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches (id),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  text       text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_match_idx ON chat_messages (match_id, id DESC);

INSERT INTO matches (id, name, team_a, team_b)
VALUES ('demo', 'Mumbai Monsoons v Chennai Comets', 'Mumbai Monsoons', 'Chennai Comets');
