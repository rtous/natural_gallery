-- Totals per day. kind: 'visitors' (key ''), 'tag' (key: the tag) or 'video' (key: the video's id).
CREATE TABLE stats (
  day  TEXT NOT NULL,                         -- YYYY-MM-DD, Madrid time
  kind TEXT NOT NULL CHECK (kind IN ('visitors', 'tag', 'video')),
  key  TEXT NOT NULL,
  n    INTEGER NOT NULL,
  PRIMARY KEY (day, kind, key)
);

-- Only to count each visitor once a day. Both are emptied when the next day's first visitor arrives.
CREATE TABLE visitor_salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL);
CREATE TABLE visitor_hashes (day TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (day, hash));
