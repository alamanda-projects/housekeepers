"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type {
  ConnectionSummary,
  OverviewData,
  OverviewTable,
  TableSeriesPoint,
} from "@/lib/app-data";
import type { Locale } from "@/lib/copy";
import type { Copy } from "@/lib/copy/types";
import type { ConnectionType } from "@/lib/config/config";
import { getCopy } from "@/lib/copy";
import { fill, formatAge, formatBytesValue } from "@/lib/format";
import { formatFullEstimate, formatSummaryGrowth } from "@/lib/display";
import MapView from "./MapView";
import ListView, { type SortKey } from "./ListView";
import DetailPanel from "./DetailPanel";
import NeedsAttentionPanel from "./NeedsAttentionPanel";
import {
  countAttentionFilter,
  parseAttentionFilter,
  type AttentionFilter,
} from "@/lib/history/attention";

interface UrlState {
  connection: string;
  view: "map" | "list" | null;
  schema: string | null;
  q: string;
  sort: SortKey;
  table: number | null;
  lang: Locale;
  filter: AttentionFilter;
  attention: boolean;
}

const SORTS: SortKey[] = ["size-desc", "size-asc", "name-asc", "name-desc"];
const FIRST_DATA_POLL_MS = 1000;
const NORMAL_POLL_MS = 10000;

type ConnectionErrorKey = keyof Copy["connectionErrors"];
type AppErrorKey = keyof Copy["errors"];
type LoadError =
  | { kind: "connection"; key: ConnectionErrorKey }
  | { kind: "app"; key: AppErrorKey };

const CONNECTION_ERROR_KEYS: ConnectionErrorKey[] = [
  "AUTH_FAILED",
  "UNREACHABLE",
  "DATABASE_NOT_FOUND",
  "PERMISSION_DENIED",
  "TIMEOUT",
  "UNSUPPORTED_VERSION",
  "UNKNOWN",
];
const APP_ERROR_KEYS: AppErrorKey[] = [
  "VALIDATION_FAILED",
  "HOST_NOT_ALLOWED",
  "NOT_FOUND",
  "METHOD_NOT_ALLOWED",
  "INTERNAL",
];

function loadErrorFromCode(raw: unknown): LoadError {
  if (typeof raw === "string") {
    if ((CONNECTION_ERROR_KEYS as string[]).includes(raw)) {
      return { kind: "connection", key: raw as ConnectionErrorKey };
    }
    if ((APP_ERROR_KEYS as string[]).includes(raw)) {
      return { kind: "app", key: raw as AppErrorKey };
    }
  }
  return { kind: "connection", key: "UNKNOWN" };
}

function loadErrorFromBody(body: unknown): LoadError {
  if (typeof body !== "object" || body === null) {
    return { kind: "connection", key: "UNKNOWN" };
  }
  const record = body as { error?: { code?: unknown } };
  return loadErrorFromCode(record.error?.code);
}

function loadErrorMessages(
  copy: Copy,
  error: LoadError,
  connectionType?: ConnectionType,
): { cause: string; fix: string } {
  if (error.kind === "app") {
    return { cause: copy.errors[error.key], fix: copy.common.appErrorFix };
  }
  if (connectionType === "mysql") {
    const override = copy.connectionErrorsMysql[error.key];
    if (override) return override;
  }
  return copy.connectionErrors[error.key] ?? copy.connectionErrors.UNKNOWN;
}

function parseState(
  query: Record<string, string | undefined>,
  connections: ConnectionSummary[],
  defaultConnection: string,
  defaultLang: Locale,
): UrlState {
  const requestedConnection = query.connection;
  const connection =
    connections.some((item) => item.name === requestedConnection)
      ? requestedConnection!
      : defaultConnection;
  const view = query.view === "map" || query.view === "list" ? query.view : null;
  const lang =
    query.lang === "id" || query.lang === "en" ? query.lang : defaultLang;
  const sort = SORTS.includes(query.sort as SortKey)
    ? (query.sort as SortKey)
    : "size-desc";
  const tableRaw = query.table;
  const table =
    tableRaw && /^\d+$/.test(tableRaw) && Number(tableRaw) > 0
      ? Number(tableRaw)
      : null;
  return {
    connection,
    view,
    schema: query.schema && query.schema.length > 0 ? query.schema : null,
    q: query.q ?? "",
    sort,
    table,
    lang,
    filter: parseAttentionFilter(query.filter),
    attention: query.attention === "all",
  };
}

function toSearch(state: UrlState, defaultLang: Locale): string {
  const params = new URLSearchParams();
  if (state.connection) params.set("connection", state.connection);
  if (state.view) params.set("view", state.view);
  if (state.schema) params.set("schema", state.schema);
  if (state.q.trim()) params.set("q", state.q);
  if (state.sort !== "size-desc") params.set("sort", state.sort);
  if (state.table !== null) params.set("table", String(state.table));
  if (state.lang !== defaultLang) params.set("lang", state.lang);
  if (state.filter !== "all") params.set("filter", state.filter);
  if (state.attention) params.set("attention", "all");
  return params.toString();
}

interface AppShellProps {
  connections: ConnectionSummary[];
  initialOverview: OverviewData;
  initialQuery: Record<string, string | undefined>;
  defaultLang: Locale;
  initialNow: number;
  demoNotice?: boolean;
}

export default function AppShell({
  connections,
  initialOverview,
  initialQuery,
  defaultLang,
  initialNow,
  demoNotice = false,
}: AppShellProps) {
  const defaultConnection = initialOverview.connection.name;
  const initialState = parseState(
    initialQuery,
    connections,
    defaultConnection,
    defaultLang,
  );

  const [state, setState] = useState<UrlState>(initialState);
  const [overview, setOverview] = useState<OverviewData | null>(initialOverview);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [capacityHelpOpen, setCapacityHelpOpen] = useState(false);
  const [detailSeries, setDetailSeries] = useState<TableSeriesPoint[]>([]);
  const [now, setNow] = useState(initialNow);
  const overviewRef = useRef<OverviewData | null>(initialOverview);
  const lastTableRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const overviewSignatureRef = useRef(JSON.stringify(initialOverview));
  const panelRef = useRef<HTMLElement>(null);
  const helpButtonRef = useRef<HTMLButtonElement>(null);
  const helpDialogRef = useRef<HTMLDivElement>(null);
  const helpWasOpenRef = useRef(false);
  const historyIndexRef = useRef(0);
  const historyUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    overviewRef.current = overview;
  }, [overview]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 639px)");
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    document.documentElement.lang = state.lang;
  }, [state.lang]);

  useEffect(() => {
    if (state.table !== null) {
      lastTableRef.current = state.table;
      panelRef.current?.focus({ preventScroll: true });
      return;
    }
    const last = lastTableRef.current;
    if (last === null) return;
    lastTableRef.current = null;
    const element =
      document.querySelector<HTMLElement>(`[data-table-id="${last}"]`) ??
      document.querySelector<HTMLElement>("[data-map-region]");
    element?.focus({ preventScroll: true });
  }, [state.table]);

  useEffect(() => {
    if (helpOpen) {
      helpWasOpenRef.current = true;
      const dialog = helpDialogRef.current;
      if (!dialog) return;
      const focusable = dialog.querySelector<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      (focusable ?? dialog).focus();
      return;
    }
    if (helpWasOpenRef.current) {
      helpWasOpenRef.current = false;
      helpButtonRef.current?.focus();
    }
  }, [helpOpen]);

  useEffect(() => {
    if (!helpOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const dialog = helpDialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => !element.hasAttribute("disabled") && element.offsetParent !== null);
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [helpOpen]);

  const writeUrl = (next: UrlState, mode: "push" | "replace") => {
    const search = toSearch(next, defaultLang);
    const url = `${window.location.pathname}${search ? `?${search}` : ""}`;
    if (historyUrlsRef.current.length === 0) {
      historyUrlsRef.current = [`${window.location.pathname}${window.location.search}`];
      historyIndexRef.current = 0;
    }
    if (mode === "push") {
      const index = historyIndexRef.current + 1;
      historyUrlsRef.current = [
        ...historyUrlsRef.current.slice(0, index),
        url,
      ];
      historyIndexRef.current = index;
      window.history.pushState({ housekeepers: true, hkIndex: index }, "", url);
      return;
    }
    const previousUrl =
      historyIndexRef.current > 0 ? historyUrlsRef.current[historyIndexRef.current - 1] : null;
    if (previousUrl === url) {
      // Replacing here would leave the same address twice in history and make the
      // browser Back button appear to do nothing. Step back to the matching entry.
      window.history.back();
      return;
    }
    historyUrlsRef.current[historyIndexRef.current] = url;
    window.history.replaceState(
      { ...(window.history.state ?? {}), housekeepers: true, hkIndex: historyIndexRef.current },
      "",
      url,
    );
  };

  const apply = (next: UrlState, mode: "push" | "replace") => {
    setState(next);
    writeUrl(next, mode);
  };

  const loadConnection = useCallback(async (name: string) => {
    const requestId = ++requestIdRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/connections/${encodeURIComponent(name)}/overview`, {
        signal: controller.signal,
      });
      const body: unknown = await res.json().catch(() => null);
      if (requestId !== requestIdRef.current) return;
      if (
        typeof body === "object" &&
        body !== null &&
        (body as { ok?: unknown }).ok === true
      ) {
        const data = (body as { data: OverviewData }).data;
        overviewSignatureRef.current = JSON.stringify(data);
        setOverview(data);
        setLoadError(null);
      } else {
        setOverview(null);
        setLoadError(loadErrorFromBody(body));
      }
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      if ((err as { name?: string } | null)?.name === "AbortError") return;
      setOverview(null);
      setLoadError({ kind: "connection", key: "UNKNOWN" });
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, []);

  const overviewConnection = overview?.connection.name ?? null;
  const hasSnapshot = overview?.snapshot !== null && overview?.snapshot !== undefined;

  useEffect(() => {
    if (!overviewConnection || overviewConnection !== state.connection) return;
    if (loadError) return;
    const connectionName = state.connection;
    let cancelled = false;
    let timer: number | null = null;
    let controller: AbortController | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
    const schedule = (delay: number) => {
      clearTimer();
      if (cancelled) return;
      timer = window.setTimeout(() => {
        timer = null;
        void tick();
      }, delay);
    };
    const tick = async () => {
      if (cancelled || document.visibilityState !== "visible") return;
      controller?.abort();
      controller = new AbortController();
      const generation = requestIdRef.current;
      try {
        const res = await fetch(
          `/api/connections/${encodeURIComponent(connectionName)}/overview`,
          { signal: controller.signal },
        );
        const text = await res.text();
        if (cancelled || generation !== requestIdRef.current) return;
        let body: unknown = null;
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
        if (
          typeof body === "object" &&
          body !== null &&
          (body as { ok?: unknown }).ok === true
        ) {
          const data = (body as { data: OverviewData }).data;
          const signature = JSON.stringify(data);
          if (signature !== overviewSignatureRef.current) {
            overviewSignatureRef.current = signature;
            setOverview(data);
          }
        }
      } catch {
        // Background refresh failure keeps the current view.
      }
      if (!cancelled) schedule(hasSnapshot ? NORMAL_POLL_MS : FIRST_DATA_POLL_MS);
    };
    const onVisibility = () => {
      if (cancelled) return;
      if (document.visibilityState === "visible") {
        schedule(0);
      } else {
        clearTimer();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState === "visible") {
      schedule(hasSnapshot ? NORMAL_POLL_MS : FIRST_DATA_POLL_MS);
    }
    return () => {
      cancelled = true;
      clearTimer();
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [state.connection, overviewConnection, hasSnapshot, loadError]);

  useEffect(() => {
    const onPop = () => {
      const stateIndex =
        typeof (window.history.state as { hkIndex?: unknown } | null)?.hkIndex === "number"
          ? (window.history.state as { hkIndex: number }).hkIndex
          : 0;
      historyIndexRef.current = Math.max(0, stateIndex);
      const currentUrl = `${window.location.pathname}${window.location.search}`;
      historyUrlsRef.current[historyIndexRef.current] = currentUrl;
      const query: Record<string, string> = {};
      const search = new URLSearchParams(window.location.search);
      search.forEach((value, key) => {
        query[key] = value;
      });
      const next = parseState(query, connections, defaultConnection, defaultLang);
      setState(next);
      if (overviewRef.current?.connection.name !== next.connection) {
        void loadConnection(next.connection);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [connections, defaultConnection, defaultLang, loadConnection]);

  const copy = getCopy(state.lang);
  const effectiveView = state.view ?? (narrow ? "list" : "map");

  const applyState = (next: UrlState, mode: "push" | "replace") => {
    apply(next, mode);
  };

  const selectTable = (id: number) => {
    applyState({ ...state, table: id }, "push");
  };

  const closeTable = () => {
    if (state.table === null) return;
    applyState({ ...state, table: null }, "replace");
  };

  const closeSchema = () => {
    if (state.schema === null) return;
    applyState({ ...state, schema: null }, "replace");
  };

  const zoomSchema = (schema: string) => {
    applyState({ ...state, schema, table: null }, "push");
  };

  const clearZoom = () => {
    applyState({ ...state, schema: null }, "replace");
  };

  const changeConnection = (name: string) => {
    if (name === state.connection) return;
    applyState({ ...state, connection: name, schema: null, table: null }, "push");
    void loadConnection(name);
  };

  const changeView = (view: "map" | "list") => {
    if (view === effectiveView && state.view === view) return;
    applyState(
      { ...state, view, attention: view === "list" ? state.attention : false },
      "push",
    );
  };

  const changeFilter = (filter: AttentionFilter) => {
    applyState({ ...state, filter, attention: false }, "push");
  };

  const showAllAttention = () => {
    applyState(
      { ...state, view: "list", attention: true, filter: "all", schema: null, table: null },
      "push",
    );
  };

  const clearAttention = () => {
    if (!state.attention) return;
    applyState({ ...state, attention: false }, "replace");
  };

  const changeLang = (lang: Locale) => {
    applyState({ ...state, lang }, "replace");
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (helpOpen) {
        event.preventDefault();
        setHelpOpen(false);
        return;
      }
      if (state.table !== null) {
        event.preventDefault();
        closeTable();
        return;
      }
      if (state.schema !== null) {
        event.preventDefault();
        closeSchema();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const selectedTable: OverviewTable | null =
    state.table !== null && overview
      ? overview.tables.find((table) => table.id === state.table) ?? null
      : null;

  const selectedTableId = selectedTable?.id ?? null;
  const overviewConnectionName = overview?.connection.name ?? null;
  const snapshotTakenAt = overview?.snapshot?.takenAt ?? null;

  useEffect(() => {
    if (selectedTableId === null || !overviewConnectionName) {
      setDetailSeries([]);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setDetailSeries([]);
    void (async () => {
      try {
        const res = await fetch(
          `/api/connections/${encodeURIComponent(overviewConnectionName)}/tables/${selectedTableId}`,
          { signal: controller.signal },
        );
        const body: unknown = await res.json().catch(() => null);
        if (cancelled) return;
        if (
          typeof body === "object" &&
          body !== null &&
          (body as { ok?: unknown }).ok === true
        ) {
          const data = (body as { data: { series?: TableSeriesPoint[] } }).data;
          setDetailSeries(Array.isArray(data.series) ? data.series : []);
        }
      } catch {
        // The detail chart is optional; the panel still shows the overview data.
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [selectedTableId, overviewConnectionName, snapshotTakenAt]);

  const hrefForTable = (id: number) => {
    const next = { ...state, table: id };
    const search = toSearch(next, defaultLang);
    return `${typeof window !== "undefined" ? window.location.pathname : "/"}?${search}`;
  };

  let freshness: string | null = null;
  if (overview?.snapshot) {
    const age = formatAge(now - overview.snapshot.takenAt, copy.time);
    const failedAfter =
      overview.latestAttempt !== null &&
      !overview.latestAttempt.ok &&
      overview.latestAttempt.takenAt > overview.snapshot.takenAt;
    freshness = fill(failedAfter ? copy.nav.dataFailed : copy.nav.dataLabel, { age });
  }

  const box = overview?.box ?? null;
  const snapshot = overview?.snapshot ?? null;
  const warnings = snapshot?.warnings ?? [];

  const summaryExtra: React.ReactNode[] = [];
  if (overview?.usedGrowth30Bytes !== null && overview?.usedGrowth30Bytes !== undefined) {
    summaryExtra.push(
      <span key="growth">
        {fill(copy.summary.growth30, {
          growth: formatSummaryGrowth(overview.usedGrowth30Bytes, state.lang),
        })}
      </span>,
    );
  }
  if (overview?.fullEstimate) {
    summaryExtra.push(
      <span key="estimate">{formatFullEstimate(overview.fullEstimate, copy)}</span>,
    );
  }
  const summaryExtraNodes =
    summaryExtra.length > 0 ? (
      <>
        {summaryExtra.map((node, index) => (
          <Fragment key={index}>
            <span>·</span>
            {node}
          </Fragment>
        ))}
      </>
    ) : null;

  let summaryContent: React.ReactNode = null;
  if (snapshot) {
    if (!box) {
      summaryContent = <span>{copy.summary.databaseUnknown}</span>;
    } else {
      const used = formatBytesValue(box.usedBytes, state.lang);
      if (box.excessBytes > 0) {
        summaryContent = (
          <span className="flex flex-wrap items-center gap-1">
            <span>{fill(copy.summary.usedOnly, { used })}</span>
            <span>·</span>
            <span>
              {fill(copy.summary.overCapacity, {
                excess: formatBytesValue(box.excessBytes, state.lang),
              })}
            </span>
            {summaryExtraNodes}
          </span>
        );
      } else if (box.source === "unknown" || box.usedPercent === null) {
        summaryContent = (
          <span className="flex flex-wrap items-center gap-2">
            <span>{fill(copy.summary.usedOnly, { used })}</span>
            <span>·</span>
            <span>{copy.summary.capacityUnknown}</span>
            <button
              type="button"
              onClick={() => setCapacityHelpOpen((value) => !value)}
              aria-expanded={capacityHelpOpen}
              className="border border-current px-2 py-0.5 text-sm"
            >
              {copy.summary.fillCapacity}
            </button>
            {summaryExtraNodes}
          </span>
        );
      } else {
        const percentText =
          box.usedPercent === 0 && box.usedBytes > 0
            ? "<1"
            : String(box.usedPercent);
        summaryContent = (
          <span className="flex flex-wrap items-center gap-1">
            <span>
              {fill(copy.summary.usedOfCapacity, {
                used,
                capacity: formatBytesValue(box.outerBytes, state.lang),
                percent: percentText,
              })}
            </span>
            {summaryExtraNodes}
          </span>
        );
      }
    }
  }

  const activeConnection =
    connections.find((item) => item.name === state.connection) ?? connections[0];

  let mainState: React.ReactNode = null;
  if (loading) {
    mainState = <p className="p-4 text-sm">{copy.common.loading}</p>;
  } else if (loadError) {
    const info = loadErrorMessages(copy, loadError, activeConnection?.type);
    mainState = (
      <div className="space-y-2 p-4 text-sm">
        <p>{info.cause}</p>
        <p>{info.fix}</p>
        <button
          type="button"
          onClick={() => void loadConnection(state.connection)}
          className="border border-current px-2 py-1 text-sm"
        >
          {copy.common.retry}
        </button>
      </div>
    );
  } else if (!overview) {
    mainState = <p className="p-4 text-sm">{copy.common.loading}</p>;
  } else if (!overview.snapshot) {
    if (overview.latestAttempt && !overview.latestAttempt.ok) {
      const info = loadErrorMessages(
        copy,
        loadErrorFromCode(overview.latestAttempt.errorCode),
        overview.connection.type,
      );
      mainState = (
        <div className="space-y-2 p-4 text-sm">
          <p>{info.cause}</p>
          <p>{info.fix}</p>
        </div>
      );
    } else {
      mainState = (
        <p className="p-4 text-sm">
          {fill(copy.nav.firstSnapshot, { name: overview.connection.name })}
        </p>
      );
    }
  } else if (overview.tables.length === 0) {
    mainState = <p className="p-4 text-sm">{copy.nav.emptyTables}</p>;
  } else {
    mainState = (
      <>
        <div className="flex flex-wrap items-center gap-2 border-y border-[var(--border)] px-4 py-2">
          <div className="flex items-center gap-1" role="group" aria-label={copy.nav.map}>
            <button
              type="button"
              aria-pressed={effectiveView === "map"}
              onClick={() => changeView("map")}
              className={`border px-2 py-1 text-sm ${
                effectiveView === "map"
                  ? "border-current bg-[var(--muted)] font-semibold"
                  : "border-[var(--border)]"
              }`}
            >
              {copy.nav.map}
            </button>
            <button
              type="button"
              aria-pressed={effectiveView === "list"}
              onClick={() => changeView("list")}
              className={`border px-2 py-1 text-sm ${
                effectiveView === "list"
                  ? "border-current bg-[var(--muted)] font-semibold"
                  : "border-[var(--border)]"
              }`}
            >
              {copy.nav.list}
            </button>
          </div>
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label={copy.attention.filterLabel}
            data-attention-filters
          >
            {(
              [
                ["all", copy.attention.filterAll],
                ["noReads", copy.attention.filterNoReads],
                ["growingFast", copy.attention.filterGrowingFast],
              ] as Array<[AttentionFilter, string]>
            ).map(([filterKey, label]) => {
              const scopedTables = state.schema
                ? overview.tables.filter((table) => table.schema === state.schema)
                : overview.tables;
              const count = countAttentionFilter(scopedTables, filterKey);
              const filterSelected = !state.attention && state.filter === filterKey;
              return (
                <button
                  key={filterKey}
                  type="button"
                  aria-pressed={filterSelected}
                  data-filter={filterKey}
                  onClick={() => changeFilter(filterKey)}
                  className={`border px-2 py-1 text-sm ${
                    filterSelected
                      ? "border-current bg-[var(--muted)] font-semibold"
                      : "border-[var(--border)]"
                  }`}
                >
                  {label} {count}
                </button>
              );
            })}
          </div>
        </div>
        <div className="p-4">
          {effectiveView === "map" && box ? (
            <MapView
              tables={overview.tables}
              box={box}
              zoomSchema={state.schema}
              selectedTableId={state.table}
              filter={state.filter}
              onSelectTable={selectTable}
              onZoomSchema={zoomSchema}
              onOpenSchemaList={(schema) =>
                applyState({ ...state, view: "list", schema, table: null }, "push")
              }
              onClearZoom={clearZoom}
              copy={copy}
              locale={state.lang}
            />
          ) : effectiveView === "list" ? (
            <ListView
              tables={overview.tables}
              selectedTableId={state.table}
              query={state.q}
              sort={state.sort}
              schemaFilter={state.schema}
              now={now}
              snapshotAt={snapshot?.takenAt ?? now}
              connectionObservedSince={overview.connectionObservedSince}
              onClearSchemaFilter={() =>
                applyState({ ...state, schema: null }, "replace")
              }
              onQuery={(q) => applyState({ ...state, q }, "replace")}
              onSort={(sort) => applyState({ ...state, sort }, "replace")}
              onSelectTable={selectTable}
              hrefForTable={hrefForTable}
              filter={state.filter}
              attentionItems={overview.attention?.items ?? []}
              attentionAll={state.attention}
              unassessedCount={overview.attention?.unassessedCount ?? 0}
              snapshotTakenAt={snapshot?.takenAt ?? now}
              onClearAttention={clearAttention}
              copy={copy}
              locale={state.lang}
            />
          ) : (
            <p className="text-sm">{copy.summary.databaseUnknown}</p>
          )}
        </div>
        <footer className="flex flex-wrap gap-4 border-t border-[var(--border)] px-4 py-2 text-xs">
          <span>
            {copy.status.active.symbol} {copy.status.active.label}
          </span>
          <span>
            {copy.status.rare.symbol} {copy.status.rare.label}
          </span>
          <span>
            {copy.status.noReads.symbol} {copy.status.noReads.label}
          </span>
          <span>
            {copy.status.notEnoughData.symbol} {copy.status.notEnoughData.label}
          </span>
        </footer>
      </>
    );
  }

  const asideClass = selectedTable
    ? "fixed inset-0 z-30 overflow-auto bg-[var(--background)] p-4 lg:static lg:inset-auto lg:z-auto lg:border-l lg:border-[var(--border)] lg:bg-transparent"
    : "border-t border-[var(--border)] p-4 lg:border-l lg:border-t-0";

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] px-4 py-3">
        <h1 className="text-lg font-semibold">{copy.home.title}</h1>
        {demoNotice && (
          <span
            data-demo-notice
            className="border border-[var(--border)] px-1 text-xs"
          >
            {copy.nav.demoNotice}
          </span>
        )}
        <label className="flex items-center gap-2 text-sm">
          <span className="sr-only">{copy.nav.connection}</span>
          <select
            value={state.connection}
            onChange={(event) => changeConnection(event.target.value)}
            aria-label={copy.nav.connection}
            className="border border-[var(--border)] bg-[var(--background)] px-2 py-1"
          >
            {connections.map((connection) => (
              <option key={connection.name} value={connection.name}>
                {connection.name}
              </option>
            ))}
          </select>
        </label>
        <div className="ml-auto flex flex-wrap items-center gap-3 text-sm">
          {freshness && <span>{freshness}</span>}
          <div
            className="flex items-center gap-1"
            role="group"
            aria-label={copy.nav.language}
          >
            <button
              type="button"
              aria-pressed={state.lang === "id"}
              onClick={() => changeLang("id")}
              className={`border px-1 text-xs ${
                state.lang === "id" ? "border-current font-semibold" : "border-[var(--border)]"
              }`}
            >
              {copy.nav.idButton}
            </button>
            <button
              type="button"
              aria-pressed={state.lang === "en"}
              onClick={() => changeLang("en")}
              className={`border px-1 text-xs ${
                state.lang === "en" ? "border-current font-semibold" : "border-[var(--border)]"
              }`}
            >
              {copy.nav.enButton}
            </button>
          </div>
          <button
            ref={helpButtonRef}
            type="button"
            aria-label={copy.nav.help}
            onClick={() => setHelpOpen((value) => !value)}
            className="border border-current px-1 text-xs"
          >
            ?
          </button>
        </div>
      </header>

      {snapshot && (
        <section className="px-4 py-3 text-base">
          <div>{summaryContent}</div>
          {capacityHelpOpen && box && (box.source === "unknown" || box.usedPercent === null) && (
            <div className="mt-2 border border-[var(--border)] p-2 text-sm">
              <p className="font-medium">{copy.summary.fillCapacityTitle}</p>
              <p>{copy.summary.fillCapacityHelp}</p>
            </div>
          )}
          {overview?.snapshotCount === 1 && !overview.hasHistory && (
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              {copy.nav.oneSnapshotNote}
            </p>
          )}
        </section>
      )}

      <main className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="min-w-0">{mainState}</section>
        <aside ref={panelRef} tabIndex={-1} data-detail-panel className={asideClass}>
          {!selectedTable && overview?.snapshot && overview.tables.length > 0 && (
            <div className="mb-4">
              <NeedsAttentionPanel
                items={overview.attention?.items ?? []}
                unassessedCount={overview.attention?.unassessedCount ?? 0}
                snapshotTakenAt={overview.snapshot.takenAt}
                connectionObservedSince={overview.connectionObservedSince}
                onSelectTable={selectTable}
                onShowAll={showAllAttention}
                copy={copy}
                locale={state.lang}
              />
            </div>
          )}
          <DetailPanel
            key={selectedTable?.id ?? "none"}
            table={selectedTable}
            snapshot={snapshot}
            series={detailSeries}
            now={now}
            connectionObservedSince={overview?.connectionObservedSince ?? null}
            connectionType={overview?.connection.type ?? activeConnection?.type ?? "postgres"}
            onBack={closeTable}
            copy={copy}
            locale={state.lang}
          />
        </aside>
      </main>

      {helpOpen && (
        <div
          ref={helpDialogRef}
          tabIndex={-1}
          className="fixed inset-0 z-40 flex items-start justify-center bg-black/30 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={copy.help.title}
        >
          <div className="mt-16 w-full max-w-lg border border-[var(--border)] bg-[var(--background)] p-4">
            <h2 className="text-base font-semibold">{copy.help.title}</h2>
            <p className="mt-2 text-sm">{copy.help.general}</p>
            {warnings.includes("REPLICA_STATS") && (
              <p className="mt-2 text-sm">{copy.detail.replicaWarning}</p>
            )}
            <button
              type="button"
              onClick={() => setHelpOpen(false)}
              className="mt-4 border border-current px-2 py-1 text-sm"
            >
              {copy.nav.close}
            </button>
          </div>
        </div>
      )}

      {!activeConnection && (
        <p className="p-4 text-sm">{copy.nav.noConnection}</p>
      )}
    </div>
  );
}
