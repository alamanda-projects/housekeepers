-- Deterministic fixture for MySQL 8.
-- MySQL has no materialized views; that fixture exists only in PostgreSQL.

CREATE DATABASE sales;
CREATE DATABASE logs;
CREATE DATABASE crm;

-- Minimum read-only user described in docs/v1/02-architecture.md section 4.
CREATE USER IF NOT EXISTS 'housekeepers_ro'@'%' IDENTIFIED BY 'housekeepers_ro_dev';
GRANT SHOW VIEW ON *.* TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.table_io_waits_summary_by_table TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_instruments TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_consumers TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_objects TO 'housekeepers_ro'@'%';
GRANT SELECT (CHANNEL_NAME) ON performance_schema.replication_connection_configuration TO 'housekeepers_ro'@'%';

GRANT ALL PRIVILEGES ON sales.* TO 'housekeepers'@'%';
GRANT ALL PRIVILEGES ON logs.* TO 'housekeepers'@'%';
GRANT ALL PRIVILEGES ON crm.* TO 'housekeepers'@'%';

-- Regular table with data and an index.
CREATE TABLE sales.orders (
  id INT NOT NULL PRIMARY KEY,
  customer_id INT NOT NULL,
  amount DECIMAL(12, 2) NOT NULL,
  created_at DATETIME NOT NULL,
  INDEX orders_customer_idx (customer_id)
);

INSERT INTO sales.orders (id, customer_id, amount, created_at)
WITH RECURSIVE seq (n) AS (
  SELECT 1
  UNION ALL
  SELECT n + 1 FROM seq WHERE n < 120
)
SELECT
  n,
  MOD(n, 17) + 1,
  ROUND(MOD(n * 13, 1000) + 0.50, 2),
  TIMESTAMPADD(HOUR, n, '2026-01-01 00:00:00')
FROM seq;

-- Partitioned table with two partitions.
CREATE TABLE sales.events (
  id BIGINT NOT NULL,
  occurred_at DATETIME NOT NULL,
  payload VARCHAR(64) NOT NULL DEFAULT '',
  PRIMARY KEY (id, occurred_at)
) PARTITION BY RANGE (YEAR(occurred_at)) (
  PARTITION p2025 VALUES LESS THAN (2026),
  PARTITION p2026 VALUES LESS THAN (2027)
);

INSERT INTO sales.events (id, occurred_at, payload)
WITH RECURSIVE seq (n) AS (
  SELECT 1
  UNION ALL
  SELECT n + 1 FROM seq WHERE n < 60
)
SELECT
  n,
  TIMESTAMPADD(
    DAY,
    n,
    TIMESTAMPADD(
      YEAR,
      MOD(n, 2),
      '2025-01-15 00:00:00'
    )
  ),
  CONCAT('event-', n)
FROM seq;

-- Regular table with data.
CREATE TABLE logs.audit_2023 (
  id INT NOT NULL PRIMARY KEY,
  actor VARCHAR(64) NOT NULL,
  action VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL
);

INSERT INTO logs.audit_2023 (id, actor, action, created_at)
WITH RECURSIVE seq (n) AS (
  SELECT 1
  UNION ALL
  SELECT n + 1 FROM seq WHERE n < 40
)
SELECT
  n,
  CONCAT('user-', n),
  CONCAT('action-', MOD(n, 5)),
  TIMESTAMPADD(HOUR, n, '2023-01-01 00:00:00')
FROM seq;

-- Empty table.
CREATE TABLE logs.empty_table (
  id INT NOT NULL PRIMARY KEY,
  note VARCHAR(255)
);

-- Base table.
CREATE TABLE crm.customers (
  id INT NOT NULL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  segment VARCHAR(32) NOT NULL,
  created_at DATETIME NOT NULL
);

INSERT INTO crm.customers (id, name, segment, created_at)
WITH RECURSIVE seq (n) AS (
  SELECT 1
  UNION ALL
  SELECT n + 1 FROM seq WHERE n < 35
)
SELECT
  n,
  CONCAT('customer-', n),
  CASE WHEN MOD(n, 3) = 0 THEN 'large' ELSE 'small' END,
  TIMESTAMPADD(HOUR, n, '2025-06-01 00:00:00')
FROM seq;

-- Names with uppercase, spaces, and <b>.
CREATE TABLE sales.`Orders ARCHIVE` (
  id INT NOT NULL PRIMARY KEY,
  note VARCHAR(255)
);
INSERT INTO sales.`Orders ARCHIVE` (id, note)
VALUES (1, 'arsip pertama'), (2, 'arsip kedua');

CREATE TABLE crm.`Customers Lama` (
  id INT NOT NULL PRIMARY KEY,
  `Nama Lengkap` VARCHAR(255)
);
INSERT INTO crm.`Customers Lama` (id, `Nama Lengkap`)
VALUES (1, 'Ani'), (2, 'Budi'), (3, 'Citra');

CREATE TABLE logs.`Tabel <b>` (
  id INT NOT NULL PRIMARY KEY,
  `Isi <script>` VARCHAR(255)
);
INSERT INTO logs.`Tabel <b>` (id, `Isi <script>`)
VALUES (1, '<b>bukan html</b>');
