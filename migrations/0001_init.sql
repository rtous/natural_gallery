CREATE TABLE users (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE,            -- lowercase
  pw_hash    TEXT NOT NULL,                   -- PBKDF2-SHA256, base64
  pw_salt    TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,                -- SHA-256 of the cookie's token
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expires ON sessions(expires_at);

CREATE TABLE videos (
  id         TEXT PRIMARY KEY,                -- files: videos/<id>/video and videos/<id>/poster in R2
  title      TEXT NOT NULL,
  provenance TEXT NOT NULL DEFAULT 'UNDISCLOSED',
  search     TEXT NOT NULL,                   -- normalized title, tags and provenance
  type       TEXT,
  size       INTEGER,
  width      INTEGER,
  height     INTEGER,
  duration   REAL,
  has_poster INTEGER NOT NULL DEFAULT 0,
  ready      INTEGER NOT NULL DEFAULT 0,      -- 1 once the file is stored; others are hidden
  created_at INTEGER NOT NULL
);
CREATE INDEX videos_recent ON videos(ready, created_at DESC);

CREATE TABLE video_tags (
  video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  tag      TEXT NOT NULL,
  PRIMARY KEY (video_id, tag)
);
CREATE INDEX video_tags_tag ON video_tags(tag);
