-- An explicit local check-in is a human action, separate from the planned slot.
-- Older appointments remain unchanged. The stop time stays on the original booking.
CREATE TABLE local_booking_starts (
  booking_id TEXT PRIMARY KEY REFERENCES equipment_bookings(id),
  owner TEXT NOT NULL REFERENCES users(id),
  started_at INTEGER NOT NULL CHECK (started_at > 0)
);
