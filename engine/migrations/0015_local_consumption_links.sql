-- Never infer usage from a matching product name or purchase.
CREATE TABLE consumption_links (
  event_id TEXT PRIMARY KEY REFERENCES inventory_events(id),
  owner TEXT NOT NULL REFERENCES users(id),
  entry_id TEXT NOT NULL REFERENCES entries(id),
  entry_revision INTEGER NOT NULL CHECK(entry_revision>0)
);
CREATE INDEX consumption_entry ON consumption_links(owner,entry_id);
