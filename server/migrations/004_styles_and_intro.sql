-- iconic is the short version of the commentary. Balls saved before this have none, and the app shows their full line instead.
-- intro is only on the first ball of a match: the ground, pitch, weather, toss and the opening words about them.
ALTER TABLE balls ADD COLUMN iconic text NOT NULL DEFAULT '', ADD COLUMN intro jsonb;
