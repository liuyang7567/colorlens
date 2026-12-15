-- The lesson log has no FK to a research entry and cannot appear in an experiment export.
CREATE TABLE IF NOT EXISTS lesson_runs (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), entry_id TEXT NOT NULL,
  revision INTEGER NOT NULL, input TEXT NOT NULL, input_hash TEXT NOT NULL, task TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, model TEXT NOT NULL,
  created_at TEXT NOT NULL, completed_at TEXT
);
CREATE INDEX IF NOT EXISTS lesson_owner ON lesson_runs(owner,created_at);
CREATE TRIGGER IF NOT EXISTS lesson_quota BEFORE INSERT ON lesson_runs BEGIN
  SELECT CASE WHEN (SELECT used FROM ai_budgets WHERE day=substr(NEW.created_at,1,10) AND scope='global')>=100 OR
    (SELECT used FROM ai_budgets WHERE day=substr(NEW.created_at,1,10) AND scope=NEW.owner)>=10 THEN RAISE(ABORT,'AI_QUOTA') END;
  INSERT INTO ai_budgets VALUES(substr(NEW.created_at,1,10),'global',1) ON CONFLICT(day,scope) DO UPDATE SET used=used+1;
  INSERT INTO ai_budgets VALUES(substr(NEW.created_at,1,10),NEW.owner,1) ON CONFLICT(day,scope) DO UPDATE SET used=used+1;
  INSERT INTO document_usage VALUES('lesson:'||NEW.id,NEW.owner,100000);
END;
