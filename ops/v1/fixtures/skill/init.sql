-- Deterministic example database for the data-housekeeping skill fixture.
-- Load into a separate database (for example skill_fixture); do not load into ops/dev data.
-- The example inventory files under housekeeping/inventory/ are the fixed evidence
-- for the 2027-01-01 review. This script lets a human practise the five scripts.

DROP SCHEMA IF EXISTS fixture CASCADE;
CREATE SCHEMA fixture;

CREATE TABLE fixture.ownerless_notes (
  id integer PRIMARY KEY,
  note text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE fixture.legal_case (
  id integer PRIMARY KEY,
  case_ref text NOT NULL,
  opened_at date NOT NULL
);

CREATE TABLE fixture.customer_addresses (
  id integer PRIMARY KEY,
  customer_id integer NOT NULL,
  line1 text NOT NULL,
  city text NOT NULL
);

CREATE TABLE fixture.write_only_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  address_id integer,
  event_type text NOT NULL,
  payload text NOT NULL,
  occurred_at timestamptz NOT NULL,
  CONSTRAINT write_only_events_address_fk
    FOREIGN KEY (address_id) REFERENCES fixture.customer_addresses (id)
);

CREATE TABLE fixture.legacy_ledger (
  id integer PRIMARY KEY,
  account text NOT NULL,
  amount numeric(12, 2) NOT NULL,
  posted_at date NOT NULL
);

CREATE TABLE fixture.new_metric (
  id integer PRIMARY KEY,
  metric text NOT NULL,
  value numeric(12, 3) NOT NULL,
  recorded_at timestamptz NOT NULL
);

CREATE TABLE fixture.dispose_by_due (
  id integer PRIMARY KEY,
  customer_id integer NOT NULL,
  note text NOT NULL,
  created_at timestamptz NOT NULL
);

INSERT INTO fixture.ownerless_notes
SELECT g, 'note-' || g, timestamptz '2025-01-01 00:00:00+00' + (g || ' hours')::interval
FROM generate_series(1, 12) AS g;

INSERT INTO fixture.legal_case (id, case_ref, opened_at)
SELECT g, 'CASE-' || g, date '2025-02-01' + g
FROM generate_series(1, 8) AS g;

INSERT INTO fixture.customer_addresses (id, customer_id, line1, city)
SELECT g, (g % 40) + 1, 'Street ' || g, 'City ' || (g % 5)
FROM generate_series(1, 60) AS g;

INSERT INTO fixture.write_only_events (address_id, event_type, payload, occurred_at)
SELECT (g % 60) + 1, 'event-' || (g % 4), 'payload-' || g,
       timestamptz '2026-01-01 00:00:00+00' + (g || ' minutes')::interval
FROM generate_series(1, 40) AS g;

INSERT INTO fixture.legacy_ledger (id, account, amount, posted_at)
SELECT g, 'ACC-' || g, (g * 10.25)::numeric(12, 2), date '2024-01-01' + g
FROM generate_series(1, 25) AS g;

INSERT INTO fixture.new_metric (id, metric, value, recorded_at)
SELECT g, 'metric-' || g, (g * 1.5)::numeric(12, 3),
       timestamptz '2026-12-22 00:00:00+00' + (g || ' hours')::interval
FROM generate_series(1, 10) AS g;

INSERT INTO fixture.dispose_by_due (id, customer_id, note, created_at)
SELECT g, (g % 40) + 1, 'campaign-' || g,
       timestamptz '2025-06-01 00:00:00+00' + (g || ' hours')::interval
FROM generate_series(1, 30) AS g;

ANALYZE fixture.ownerless_notes;
ANALYZE fixture.legal_case;
ANALYZE fixture.customer_addresses;
ANALYZE fixture.write_only_events;
ANALYZE fixture.legacy_ledger;
ANALYZE fixture.new_metric;
ANALYZE fixture.dispose_by_due;
