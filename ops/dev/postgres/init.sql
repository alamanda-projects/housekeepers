-- Deterministic fixture for PostgreSQL 14 and 16.
-- Read-only user with no grants, as described in docs/v1/02-architecture.md §3.

CREATE ROLE housekeepers_ro LOGIN PASSWORD 'housekeepers_ro_dev';

CREATE SCHEMA sales;
CREATE SCHEMA logs;
CREATE SCHEMA crm;

-- Regular table with data and an index.
CREATE TABLE sales.orders (
  id integer PRIMARY KEY,
  customer_id integer NOT NULL,
  amount numeric(12, 2) NOT NULL,
  created_at timestamptz NOT NULL
);

INSERT INTO sales.orders (id, customer_id, amount, created_at)
SELECT
  g,
  (g % 17) + 1,
  ((g * 13) % 1000) + 0.50,
  timestamptz '2026-01-01 00:00:00+00' + (g || ' hours')::interval
FROM generate_series(1, 120) AS g;

CREATE INDEX orders_customer_idx ON sales.orders (customer_id);

-- Partitioned table with two partitions.
CREATE TABLE sales.events (
  id bigint NOT NULL,
  occurred_at timestamptz NOT NULL,
  payload text NOT NULL DEFAULT '',
  PRIMARY KEY (id, occurred_at)
) PARTITION BY RANGE (occurred_at);

CREATE TABLE sales.events_2025 PARTITION OF sales.events
  FOR VALUES FROM ('2025-01-01 00:00:00+00') TO ('2026-01-01 00:00:00+00');
CREATE TABLE sales.events_2026 PARTITION OF sales.events
  FOR VALUES FROM ('2026-01-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');

INSERT INTO sales.events (id, occurred_at, payload)
SELECT
  g,
  timestamptz '2025-01-15 00:00:00+00'
    + ((g % 2) * interval '1 year')
    + (g || ' days')::interval,
  'event-' || g
FROM generate_series(1, 60) AS g;

-- Regular table with data.
CREATE TABLE logs.audit_2023 (
  id integer PRIMARY KEY,
  actor text NOT NULL,
  action text NOT NULL,
  created_at timestamptz NOT NULL
);

INSERT INTO logs.audit_2023 (id, actor, action, created_at)
SELECT
  g,
  'user-' || g,
  'action-' || (g % 5),
  timestamptz '2023-01-01 00:00:00+00' + (g || ' hours')::interval
FROM generate_series(1, 40) AS g;

-- Empty table.
CREATE TABLE logs.empty_table (
  id integer PRIMARY KEY,
  note text
);

-- Base table and a materialized view.
CREATE TABLE crm.customers (
  id integer PRIMARY KEY,
  name text NOT NULL,
  segment text NOT NULL,
  created_at timestamptz NOT NULL
);

INSERT INTO crm.customers (id, name, segment, created_at)
SELECT
  g,
  'customer-' || g,
  CASE WHEN g % 3 = 0 THEN 'large' ELSE 'small' END,
  timestamptz '2025-06-01 00:00:00+00' + (g || ' hours')::interval
FROM generate_series(1, 35) AS g;

CREATE MATERIALIZED VIEW crm.customer_summary AS
SELECT segment, count(*)::integer AS customers
FROM crm.customers
GROUP BY segment;

-- Names with uppercase, spaces, and <b>.
CREATE TABLE sales."Orders ARCHIVE" (
  id integer PRIMARY KEY,
  note text
);
INSERT INTO sales."Orders ARCHIVE" (id, note)
VALUES (1, 'arsip pertama'), (2, 'arsip kedua');

CREATE TABLE crm."Customers Lama" (
  id integer PRIMARY KEY,
  "Nama Lengkap" text
);
INSERT INTO crm."Customers Lama" (id, "Nama Lengkap")
VALUES (1, 'Ani'), (2, 'Budi'), (3, 'Citra');

CREATE TABLE logs."Tabel <b>" (
  id integer PRIMARY KEY,
  "Isi <script>" text
);
INSERT INTO logs."Tabel <b>" (id, "Isi <script>")
VALUES (1, '<b>bukan html</b>');
