-- One commentary for every ball: a catchy headline and a short line, told in the style that also decides how it looks.
ALTER TABLE balls RENAME COLUMN iconic TO headline;
ALTER TABLE balls ADD COLUMN style text NOT NULL DEFAULT 'punch';
