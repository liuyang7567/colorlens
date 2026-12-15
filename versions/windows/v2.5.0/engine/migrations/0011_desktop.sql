-- One physical SQLite file per local Windows profile. The smaller limits from the
-- hosted database are inappropriate for archives of full-resolution photos.
DROP TRIGGER document_quota;
CREATE TRIGGER document_quota BEFORE INSERT ON document_usage BEGIN
 SELECT CASE WHEN NEW.size>450000 OR
 (SELECT doc_bytes FROM users WHERE id=NEW.owner)+NEW.size>536870912
 THEN RAISE(ABORT,'DOCUMENT_QUOTA') END;
END;
DROP TRIGGER file_quota;
CREATE TRIGGER file_quota BEFORE INSERT ON files BEGIN
 SELECT CASE WHEN (SELECT file_bytes FROM users WHERE id=NEW.owner)+NEW.size>4294967296
 THEN RAISE(ABORT,'FILE_QUOTA') END;
END;
CREATE TABLE desktop_workspace(singleton INTEGER PRIMARY KEY CHECK(singleton=1), owner TEXT UNIQUE NOT NULL REFERENCES users(id));
PRAGMA application_id=1129074244;
