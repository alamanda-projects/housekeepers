import type { ErrorCode } from "@/lib/api/error-codes";
import type { ConnectorErrorCode } from "@/lib/connectors/types";
import type { ConfigErrorCode } from "@/lib/config/config";

export interface Copy {
  home: {
    title: string;
    description: string;
  };
  errors: Record<ErrorCode, string>;
  configErrors: Record<ConfigErrorCode, string>;
  connectionErrors: Record<ConnectorErrorCode, { cause: string; fix: string }>;
  common: {
    unavailable: string;
    loading: string;
    retry: string;
    appErrorFix: string;
    new: string;
  };
  nav: {
    map: string;
    list: string;
    connection: string;
    language: string;
    idButton: string;
    enButton: string;
    help: string;
    close: string;
    dataLabel: string;
    dataFailed: string;
    firstSnapshot: string;
    oneSnapshotNote: string;
    emptyTables: string;
    noConnection: string;
    configErrorTitle: string;
    configIssue: string;
  };
  status: {
    active: { symbol: string; label: string };
    rare: { symbol: string; label: string };
    noReads: { symbol: string; label: string };
    notEnoughData: { symbol: string; label: string };
    growingFast: string;
  };
  summary: {
    usedOfCapacity: string;
    usedOnly: string;
    capacityUnknown: string;
    fillCapacity: string;
    overCapacity: string;
    databaseUnknown: string;
    fillCapacityTitle: string;
    fillCapacityHelp: string;
    growth30: string;
    fullEstimateMonths: string;
    fullEstimateDays: string;
  };
  map: {
    allSchemas: string;
    other: string;
    system: string;
    outside: string;
    free: string;
    mapRegion: string;
    schemaLabel: string;
    matchingCount: string;
    excluded: string;
  };
  attention: {
    title: string;
    empty: string;
    notAssessed: string;
    showAll: string;
    backToAll: string;
    filterLabel: string;
    filterAll: string;
    filterNoReads: string;
    filterGrowingFast: string;
    growthInvolved: string;
  };
  detail: {
    back: string;
    hint: string;
    copyName: string;
    copied: string;
    copyFailed: string;
    size: string;
    dataIndex: string;
    rows: string;
    growth: string;
    growthWindow: string;
    reads: string;
    writes: string;
    chartTitle: string;
    observedDays: string;
    observedDaysWithReset: string;
    observedDaysResetUnknown: string;
    rowApprox: string;
    rowUnits: {
      thousand: string;
      million: string;
      billion: string;
      trillion: string;
    };
    sourcesButton: string;
    sourcesTitle: string;
    snapshotTime: string;
    statsReset: string;
    neverReset: string;
    warnings: string;
    replicaWarning: string;
    views: string;
    viewsList: string;
    columns: string;
    columnsList: string;
    caveats: string;
    caveatReads: string;
    caveatRows: string;
    caveatSize: string;
  };
  list: {
    involvedHeader: string;
    reasonHeader: string;
    attentionBack: string;
    searchPlaceholder: string;
    tableHeader: string;
    sizeHeader: string;
    growthHeader: string;
    readsHeader: string;
    writesHeader: string;
    statusHeader: string;
    showing: string;
    noMatches: string;
    sortByTable: string;
    sortBySize: string;
    sortAscending: string;
    sortDescending: string;
    schemaFilter: string;
  };
  time: {
    justNow: string;
    minutesAgo: string;
    hoursAgo: string;
    daysAgo: string;
    today: string;
    yesterday: string;
    moreThanDaysAgo: string;
  };
  help: {
    title: string;
    general: string;
  };
}
