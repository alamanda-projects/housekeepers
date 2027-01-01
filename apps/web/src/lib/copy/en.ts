import type { Copy } from "./types";

const en: Copy = {
  home: {
    title: "housekeepers",
    description: "See what fills your database, and decide what to do about it.",
  },
  errors: {
    VALIDATION_FAILED: "The request is not valid.",
    HOST_NOT_ALLOWED: "This host is not allowed to open the app.",
    NOT_FOUND: "We could not find what you were looking for.",
    METHOD_NOT_ALLOWED: "This method is not supported.",
    INTERNAL: "Something went wrong in the app.",
  },
  connectionErrors: {
    AUTH_FAILED: {
      cause: "The database rejected the user or password.",
      fix: "Check the user and password in .env, then run the snapshot again.",
    },
    UNREACHABLE: {
      cause: "The database cannot be reached.",
      fix: "Check the host, port, and network, then run the snapshot again.",
    },
    DATABASE_NOT_FOUND: {
      cause: "The database does not exist.",
      fix: "Check the database name in the connection URL, then run the snapshot again.",
    },
    PERMISSION_DENIED: {
      cause: "This user does not have enough permission to read metadata.",
      fix: "Use a read-only user as described in the data-housekeeping skill.",
    },
    TIMEOUT: {
      cause: "The database did not answer in time.",
      fix: "Check the network or database load, then run the snapshot again.",
    },
    UNSUPPORTED_VERSION: {
      cause: "This database version is not supported yet.",
      fix: "Use PostgreSQL 14 or newer.",
    },
    UNKNOWN: {
      cause: "The connection failed for an unknown reason.",
      fix: "Check the connection configuration, then run the snapshot again.",
    },
  },
  common: {
    unavailable: "not available",
    loading: "Loading…",
    retry: "Try again",
  },
  nav: {
    map: "Map",
    list: "List",
    connection: "Connection",
    language: "Language",
    idButton: "ID",
    enButton: "EN",
    help: "Help",
    close: "Close",
    dataLabel: "Data {age}",
    dataFailed: "Data {age} · failed to update",
    firstSnapshot: "Taking the first data from {name}…",
    oneSnapshotNote: "Activity starts being readable after the next snapshot",
    emptyTables: "No tables visible to this user yet",
    noConnection: "No connection is configured yet.",
    configErrorTitle: "Configuration is invalid",
    configIssue: "{key} (line {line}): {message}",
  },
  status: {
    active: { symbol: "●", label: "active" },
    rare: { symbol: "◐", label: "rarely read" },
    noReads: { symbol: "○", label: "no reads seen" },
    notEnoughData: { symbol: "?", label: "not enough data yet" },
    growingFast: "growing fast",
  },
  summary: {
    usedOfCapacity: "{used} of {capacity} used ({percent}%)",
    usedOnly: "{used} used",
    capacityUnknown: "capacity not filled in",
    fillCapacity: "How to fill it in",
    overCapacity: "{excess} over the configured capacity. Check the capacity value.",
    databaseUnknown: "Database size is not available",
    fillCapacityTitle: "Fill in capacity",
    fillCapacityHelp:
      "Add capacity: 500GB to housekeepers.yaml for this connection, or set node_exporter if disk capacity is read automatically. Save the file and run the next snapshot.",
  },
  map: {
    allSchemas: "All schemas",
    other: "+{n} other",
    system: "system and other",
    outside: "outside this database",
    free: "free",
    mapRegion: "Storage map",
    schemaLabel: "Schema",
  },
  detail: {
    back: "< Back",
    hint: "Click a box to see table details.",
    copyName: "Copy name",
    copied: "Name copied",
    copyFailed: "Clipboard is not available. Copy the name from this box:",
    size: "Size",
    dataIndex: "data {data} · index {index}",
    rows: "Rows",
    rowApprox: "± {n}",
    rowUnits: {
      thousand: "thousand",
      million: "million",
      billion: "billion",
      trillion: "trillion",
    },
    sourcesButton: "Number sources",
    sourcesTitle: "Number sources",
    snapshotTime: "Snapshot time",
    statsReset: "Statistics reset",
    neverReset: "unknown",
    warnings: "Source warnings",
    replicaWarning:
      "This database is a replica. Read counters only record reads on this replica, so reads on the primary are not visible.",
    views: "Views",
    viewsList: "pg_class, pg_namespace, pg_table_size, pg_indexes_size, pg_stat_user_tables, pg_database_size, pg_stat_database",
    columns: "Columns",
    columnsList: "relname, relkind, reltuples, seq_scan, idx_scan, n_tup_ins, n_tup_upd, n_tup_del",
    caveats: "What can make the numbers off",
    caveatReads:
      "Read counters include every scan: applications, pg_dump, foreign-key checks, and UPDATEs looking up rows.",
    caveatRows:
      "The row estimate comes from database statistics and can be off; tables that have not been analyzed have no estimate.",
    caveatSize:
      "Sizes come from table and index sizes in the database catalog, never from reading table contents.",
  },
  list: {
    searchPlaceholder: "Search…",
    tableHeader: "TABLE",
    sizeHeader: "SIZE",
    statusHeader: "STATUS",
    showing: "Showing {shown} of {total} · click a row to open the same detail panel",
    noMatches: "No matching tables.",
    sortByTable: "Sort by name",
    sortBySize: "Sort by size",
    sortAscending: "ascending",
    sortDescending: "descending",
    schemaFilter: "Filtered to schema {schema}",
  },
  time: {
    justNow: "just now",
    minutesAgo: "{n} minutes ago",
    hoursAgo: "{n} hours ago",
    daysAgo: "{n} days ago",
  },
  help: {
    title: "Number sources",
    general:
      "The app reads metadata only: table and index sizes from the database catalog, row estimates from statistics, and capacity from capacity or node_exporter. Table contents are never read.",
  },
};

export default en;
