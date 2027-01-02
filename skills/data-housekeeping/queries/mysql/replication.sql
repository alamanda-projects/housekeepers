SELECT
  (SELECT COUNT(*)
     FROM performance_schema.replication_connection_configuration
  ) AS replication_channels,
  @@global.innodb_read_only AS innodb_read_only;
