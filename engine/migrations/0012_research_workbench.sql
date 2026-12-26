-- P01/P02/P06 remain private to the Windows owner. These tables never create a
-- team scope and keep immutable snapshots for every revision.
CREATE TABLE research_projects (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  plan TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('planning','active','paused','closed')),
  tags TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>=1),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX research_projects_owner ON research_projects(owner,deleted,updated_at);

CREATE TABLE research_project_versions (
  project_id TEXT NOT NULL REFERENCES research_projects(id),
  owner TEXT NOT NULL REFERENCES users(id),
  revision INTEGER NOT NULL CHECK(revision>=1),
  snapshot TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(project_id,revision)
);
CREATE INDEX research_project_versions_owner ON research_project_versions(owner,project_id,revision);

CREATE TABLE research_project_entry_links (
  project_id TEXT NOT NULL REFERENCES research_projects(id),
  entry_id TEXT NOT NULL REFERENCES entries(id),
  owner TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY(project_id,entry_id)
);
CREATE INDEX research_project_entry_links_owner ON research_project_entry_links(owner,project_id);

CREATE TABLE research_individuals (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES research_projects(id),
  label TEXT NOT NULL,
  species TEXT NOT NULL,
  group_name TEXT NOT NULL,
  sample_id TEXT,
  metadata TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>=1),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX research_individuals_project ON research_individuals(owner,project_id,deleted,updated_at);

CREATE TABLE research_individual_versions (
  individual_id TEXT NOT NULL REFERENCES research_individuals(id),
  owner TEXT NOT NULL REFERENCES users(id),
  revision INTEGER NOT NULL CHECK(revision>=1),
  snapshot TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(individual_id,revision)
);
CREATE INDEX research_individual_versions_owner ON research_individual_versions(owner,individual_id,revision);

CREATE TABLE research_events (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES research_projects(id),
  individual_id TEXT NOT NULL REFERENCES research_individuals(id),
  sample_id TEXT,
  kind TEXT NOT NULL CHECK(kind IN ('observation','weight','medication','imaging','epigenetic','deviation','endpoint','death','sudden_death','custom')),
  planned_at TEXT NOT NULL DEFAULT '',
  actual_at TEXT NOT NULL DEFAULT '',
  recorded_at TEXT NOT NULL,
  data TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>=1),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX research_events_individual ON research_events(owner,project_id,individual_id,deleted,actual_at,planned_at);

CREATE TABLE research_event_versions (
  event_id TEXT NOT NULL REFERENCES research_events(id),
  owner TEXT NOT NULL REFERENCES users(id),
  revision INTEGER NOT NULL CHECK(revision>=1),
  snapshot TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(event_id,revision)
);
CREATE INDEX research_event_versions_owner ON research_event_versions(owner,event_id,revision);

CREATE TABLE research_reviews (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES research_projects(id),
  entry_id TEXT,
  selection TEXT NOT NULL,
  preview TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>=1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX research_reviews_project ON research_reviews(owner,project_id,updated_at);

CREATE TABLE research_review_versions (
  review_id TEXT NOT NULL REFERENCES research_reviews(id),
  owner TEXT NOT NULL REFERENCES users(id),
  revision INTEGER NOT NULL CHECK(revision>=1),
  snapshot TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(review_id,revision)
);
CREATE INDEX research_review_versions_owner ON research_review_versions(owner,review_id,revision);

CREATE TRIGGER research_project_version_usage AFTER INSERT ON research_project_versions BEGIN
  INSERT INTO document_usage VALUES('research-project:'||NEW.project_id||':'||NEW.revision,NEW.owner,length(CAST(NEW.snapshot||NEW.reason AS BLOB))+512);
END;
CREATE TRIGGER research_individual_version_usage AFTER INSERT ON research_individual_versions BEGIN
  INSERT INTO document_usage VALUES('research-individual:'||NEW.individual_id||':'||NEW.revision,NEW.owner,length(CAST(NEW.snapshot||NEW.reason AS BLOB))+512);
END;
CREATE TRIGGER research_event_version_usage AFTER INSERT ON research_event_versions BEGIN
  INSERT INTO document_usage VALUES('research-event:'||NEW.event_id||':'||NEW.revision,NEW.owner,length(CAST(NEW.snapshot||NEW.reason AS BLOB))+512);
END;
CREATE TRIGGER research_review_version_usage AFTER INSERT ON research_review_versions BEGIN
  INSERT INTO document_usage VALUES('research-review:'||NEW.review_id||':'||NEW.revision,NEW.owner,length(CAST(NEW.snapshot AS BLOB))+512);
END;
