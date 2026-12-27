-- A note belongs to one notebook entry. Its references never change the
-- reservation ledger, the instrument archive, or the notebook template.
CREATE TABLE assay_notes (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(id),
  entry_id TEXT NOT NULL REFERENCES entries(id),
  entry_revision INTEGER NOT NULL CHECK(entry_revision>0),
  revision INTEGER NOT NULL CHECK(revision>0),
  method TEXT NOT NULL CHECK(method IN ('od','qpcr','elisa','image','blot','flow','other')),
  booking_id TEXT REFERENCES equipment_bookings(id),
  snapshot_id TEXT REFERENCES analyses(id),
  content TEXT NOT NULL CHECK(json_valid(content)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX assay_notes_entry ON assay_notes(owner,entry_id,updated_at);
CREATE INDEX assay_notes_booking ON assay_notes(owner,booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX assay_notes_snapshot ON assay_notes(owner,snapshot_id) WHERE snapshot_id IS NOT NULL;

CREATE TABLE assay_note_versions (
  note_id TEXT NOT NULL REFERENCES assay_notes(id),
  owner TEXT NOT NULL REFERENCES users(id),
  entry_id TEXT NOT NULL REFERENCES entries(id),
  revision INTEGER NOT NULL CHECK(revision>0),
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(note_id,revision)
);
CREATE TRIGGER assay_note_version_usage AFTER INSERT ON assay_note_versions BEGIN
  INSERT INTO document_usage VALUES('assay-note:'||NEW.note_id||':'||NEW.revision,NEW.owner,
    length(CAST(NEW.snapshot||NEW.reason AS BLOB))+512);
END;
