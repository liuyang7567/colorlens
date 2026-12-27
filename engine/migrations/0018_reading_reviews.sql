-- A digital transcript can cite a notebook image. Never infer a match from a filename.
CREATE TABLE reading_reviews (
  file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  owner TEXT NOT NULL REFERENCES users(id),
  entry_id TEXT NOT NULL REFERENCES entries(id),
  data TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX reading_reviews_by_entry ON reading_reviews(owner,entry_id,created_at);
