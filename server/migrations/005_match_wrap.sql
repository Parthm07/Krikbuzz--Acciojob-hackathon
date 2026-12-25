-- wrap is only on the last ball of a match: the result, the best players, the big moment and a short closing story.
ALTER TABLE balls ADD COLUMN wrap jsonb;
