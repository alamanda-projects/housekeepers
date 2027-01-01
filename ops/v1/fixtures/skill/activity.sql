-- Run after init.sql in a fresh psql session to give the live example deterministic activity.
-- Resets counters for this database, then makes one write without a read on
-- fixture.write_only_events and one read on fixture.dispose_by_due.
SELECT pg_stat_reset();
INSERT INTO fixture.write_only_events (address_id, event_type, payload, occurred_at)
VALUES (NULL, 'after-reset', 'write-only-example', timestamptz '2026-12-31 00:00:00+00');
SELECT count(*) AS dispose_by_due_read_probe FROM fixture.dispose_by_due;
SELECT pg_sleep(1.2);
