-- How each ball was bowled and played, and its commentary. Both are ready before the ball is bowled, so they are saved with it.
-- Not deployed yet, so the only balls so far are test ones without these.
DELETE FROM balls;
ALTER TABLE balls ADD COLUMN detail jsonb NOT NULL, ADD COLUMN commentary text NOT NULL;
DROP TABLE commentary;

-- Matches played in advance, with AI commentary. Numbered 1, 2, 3...
CREATE TABLE library (
  id    integer PRIMARY KEY,
  balls jsonb NOT NULL
);
