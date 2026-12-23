-- DRS. The saved ball is always the final decision, so a review never changes a score later.
ALTER TABLE balls
  ADD COLUMN review text CHECK (review IN ('out', 'not_out')),
  ADD CONSTRAINT balls_review_matches_wicket CHECK (review IS NULL OR (review = 'out') = (wicket IS NOT NULL));
