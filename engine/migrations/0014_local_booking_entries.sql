-- No inferred links for existing bookings. The appointment is not a measurement.
CREATE TABLE booking_entry_links (
  booking_id TEXT PRIMARY KEY REFERENCES equipment_bookings(id),
  owner TEXT NOT NULL REFERENCES users(id),
  entry_id TEXT NOT NULL REFERENCES entries(id),
  entry_revision INTEGER NOT NULL CHECK(entry_revision>0)
);
CREATE INDEX booking_entry_lookup ON booking_entry_links(owner,entry_id);
