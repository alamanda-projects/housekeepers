SELECT pg_database_size(current_database())::bigint AS database_bytes,
  (SELECT stats_reset FROM pg_stat_database WHERE datname = current_database()) AS stats_reset,
  pg_postmaster_start_time() AS started_at,
  pg_is_in_recovery() AS in_recovery,
  current_setting('server_version') AS version;
