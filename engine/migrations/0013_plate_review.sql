-- P04 is an optional local-only plate review. Candidate wells and later
-- confirmations remain separate JSON layers. Every saved revision is immutable.
CREATE TABLE plate_reviews (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(id),
  entry_id TEXT NOT NULL REFERENCES entries(id),
  entry_revision INTEGER NOT NULL CHECK(entry_revision>=1),
  plate_label TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('manual','existing_table','pasted_csv','instrument_import')),
  source_label TEXT NOT NULL,
  raw_input TEXT NOT NULL,
  candidate_wells TEXT NOT NULL,
  confirmed_wells TEXT NOT NULL,
  manual_corrections TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>=1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX plate_reviews_owner_entry ON plate_reviews(owner,entry_id,updated_at);

CREATE TABLE plate_review_versions (
  review_id TEXT NOT NULL REFERENCES plate_reviews(id),
  owner TEXT NOT NULL REFERENCES users(id),
  entry_id TEXT NOT NULL REFERENCES entries(id),
  revision INTEGER NOT NULL CHECK(revision>=1),
  snapshot TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(review_id,revision)
);
CREATE INDEX plate_review_versions_owner ON plate_review_versions(owner,entry_id,review_id,revision);

CREATE TRIGGER plate_review_version_usage AFTER INSERT ON plate_review_versions BEGIN
  INSERT INTO document_usage VALUES('plate-review:'||NEW.review_id||':'||NEW.revision,NEW.owner,length(CAST(NEW.snapshot||NEW.reason AS BLOB))+512);
END;
