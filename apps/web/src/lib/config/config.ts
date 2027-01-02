import { readFileSync } from "node:fs";
import path from "node:path";
import {
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  type Document,
  type Node,
  type Pair,
} from "yaml";
import { parseDuration, parseSize } from "./units";

export type Language = "id" | "en";
export type ConnectionType = "postgres" | "mysql";

export interface ConnectionConfig {
  name: string;
  type: ConnectionType;
  /** Resolved connection URL. Never log or store this value. */
  url: string;
  capacityBytes: number | null;
  thresholdBytes: number | null;
  nodeExporter: string | null;
  mount: string | null;
  excludeSchemas: string[];
}

export interface AppConfig {
  language: Language;
  snapshotIntervalMs: number;
  allowedHosts: string[];
  rules: {
    activeDays: number;
    idleDays: number;
    minSizeBytes: number;
  };
  connections: ConnectionConfig[];
}

export type ConfigErrorCode =
  | "yamlInvalid"
  | "rootObject"
  | "unknownKey"
  | "invalidLanguage"
  | "intervalRange"
  | "intervalDuration"
  | "allowedHostsList"
  | "rulesObject"
  | "positiveInteger"
  | "idleGreaterThanActive"
  | "invalidSize"
  | "connectionsRequired"
  | "connectionsList"
  | "connectionObject"
  | "nameFormat"
  | "nameUnique"
  | "typePostgresMysql"
  | "urlShape"
  | "envMissing"
  | "textRequired"
  | "urlHttp"
  | "stringList"
  | "readConfigFailed"
  | "configMissing";

export interface ConfigIssue {
  key: string;
  line: number;
  message: string;
  code?: ConfigErrorCode;
  params?: Record<string, string | number>;
}

export class ConfigError extends Error {
  readonly issues: ConfigIssue[];

  constructor(issues: ConfigIssue[]) {
    super(issues.map((i) => `baris ${i.line}: ${i.key}: ${i.message}`).join("\n"));
    this.name = "ConfigError";
    this.issues = issues;
  }
}

export const DEFAULT_CONFIG_PATH = "/config/housekeepers.yaml";
export const DEFAULT_DATA_DIR = "/data";
const MIN_INTERVAL_MS = 5 * 60_000;
const MAX_INTERVAL_MS = 24 * 60 * 60_000;
const CONNECTION_NAME = /^[a-z0-9-]+$/;
const ENV_PLACEHOLDER = /^\$\{([A-Z_][A-Z0-9_]*)\}$/;

export function configPath(env: Record<string, string | undefined> = process.env): string {
  return env.HOUSEKEEPERS_CONFIG || DEFAULT_CONFIG_PATH;
}

export function dataDir(env: Record<string, string | undefined> = process.env): string {
  return env.HOUSEKEEPERS_DATA || DEFAULT_DATA_DIR;
}

export function databaseFile(env: Record<string, string | undefined> = process.env): string {
  return path.join(dataDir(env), "housekeepers.db");
}

const TOP_KEYS = new Set([
  "language",
  "snapshot_interval",
  "allowed_hosts",
  "rules",
  "connections",
]);
const RULE_KEYS = new Set(["active_days", "idle_days", "min_size"]);
const CONNECTION_KEYS = new Set([
  "name",
  "type",
  "url",
  "capacity",
  "threshold",
  "node_exporter",
  "mount",
  "exclude_schemas",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function keyLine(doc: Document, lineCounter: LineCounter, keyPath: string): number {
  const segments = keyPath.match(/[^.[\]]+/g) ?? [];
  let node: unknown = doc.contents;
  let lastLine = 1;
  for (const segment of segments) {
    if (isMap(node)) {
      const pair = node.items.find(
        (item: Pair) => isScalar(item.key) && String(item.key.value) === segment,
      ) as Pair | undefined;
      if (!pair) return lastLine;
      if (isScalar(pair.key) && pair.key.range) {
        lastLine = lineCounter.linePos(pair.key.range[0]).line;
      }
      node = pair.value;
    } else if (isSeq(node)) {
      const index = Number(segment);
      const item = node.items[index] as Node | undefined;
      if (!item) return lastLine;
      if (item.range) lastLine = lineCounter.linePos(item.range[0]).line;
      node = item;
    } else {
      return lastLine;
    }
  }
  return lastLine;
}

function yamlErrorLine(
  text: string,
  lineCounter: LineCounter,
  error: { linePos?: Array<{ line: number }>; pos?: [number, number] },
): number {
  let raw = 1;
  if (error.linePos?.[0]?.line) {
    raw = error.linePos[0].line;
  } else if (error.pos && typeof error.pos[0] === "number") {
    raw = lineCounter.linePos(error.pos[0]).line;
  }
  const lines = text.split(/\r?\n/);
  let lastLine = lines.length;
  while (lastLine > 1 && lines[lastLine - 1].trim() === "") lastLine -= 1;
  return Math.min(Math.max(1, raw), Math.max(1, lastLine));
}

export function parseConfigText(
  text: string,
  env: Record<string, string | undefined> = process.env,
): AppConfig {
  const lineCounter = new LineCounter();
  let doc: Document;
  try {
    doc = parseDocument(text, {
      lineCounter,
      uniqueKeys: true,
      strict: true,
      prettyErrors: false,
    });
  } catch {
    throw new ConfigError([{ key: "yaml", line: 1, message: "YAML tidak valid", code: "yamlInvalid" }]);
  }
  if (doc.errors.length > 0) {
    const first = doc.errors[0];
    const line = yamlErrorLine(text, lineCounter, first);
    throw new ConfigError([{ key: "yaml", line, message: "YAML tidak valid", code: "yamlInvalid" }]);
  }

  const data = doc.toJS();
  const issues: ConfigIssue[] = [];

  if (!isRecord(data)) {
    throw new ConfigError([{ key: "root", line: 1, message: "harus berupa objek", code: "rootObject" }]);
  }

  const allowedKeys = (keyPath: string, value: unknown): Set<string> | null => {
    if (keyPath === "") return TOP_KEYS;
    if (keyPath === "rules") return RULE_KEYS;
    if (/^connections\[\d+\]$/.test(keyPath) && isRecord(value)) return CONNECTION_KEYS;
    return null;
  };

  const checkUnknown = (value: unknown, keyPath: string) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        const next = `${keyPath}[${index}]`;
        checkUnknown(item, next);
      });
      return;
    }
    if (!isRecord(value)) return;
    const keys = allowedKeys(keyPath, value);
    for (const key of Object.keys(value)) {
      const next = keyPath ? `${keyPath}.${key}` : key;
      if (keys && !keys.has(key)) {
        issues.push({
          key: next,
          line: keyLine(doc, lineCounter, next),
          message: "kunci tidak dikenal",
          code: "unknownKey",
        });
        continue;
      }
      checkUnknown(value[key], next);
    }
  };
  checkUnknown(data, "");

  const add = (
    key: string,
    message: string,
    code: ConfigErrorCode,
    params?: Record<string, string | number>,
  ) => {
    issues.push({
      key,
      line: keyLine(doc, lineCounter, key),
      message,
      code,
      ...(params ? { params } : {}),
    });
  };

  // language
  let language: Language = "en";
  if (data.language !== undefined) {
    if (data.language === "id" || data.language === "en") language = data.language;
    else add("language", "harus id atau en", "invalidLanguage");
  }

  // snapshot_interval
  let snapshotIntervalMs = 15 * 60_000;
  if (data.snapshot_interval !== undefined) {
    try {
      snapshotIntervalMs = parseDuration(data.snapshot_interval);
      if (snapshotIntervalMs < MIN_INTERVAL_MS || snapshotIntervalMs > MAX_INTERVAL_MS) {
        add("snapshot_interval", "harus antara 5m dan 24h", "intervalRange");
      }
    } catch {
      add("snapshot_interval", "harus berupa durasi antara 5m dan 24h", "intervalDuration");
    }
  }

  // allowed_hosts
  let allowedHosts: string[] = [];
  if (data.allowed_hosts !== undefined) {
    if (
      !Array.isArray(data.allowed_hosts) ||
      data.allowed_hosts.some((h) => typeof h !== "string" || !h.trim())
    ) {
      add("allowed_hosts", "harus berupa daftar teks", "allowedHostsList");
    } else {
      allowedHosts = data.allowed_hosts.map((h) => h.trim());
    }
  }

  // rules
  const rules = { activeDays: 7, idleDays: 90, minSizeBytes: 1_000_000_000 };
  const rulesRaw = data.rules;
  if (rulesRaw !== undefined) {
    if (!isRecord(rulesRaw)) {
      add("rules", "harus berupa objek", "rulesObject");
    } else {
      if (rulesRaw.active_days !== undefined) {
        if (
          typeof rulesRaw.active_days !== "number" ||
          !Number.isInteger(rulesRaw.active_days) ||
          rulesRaw.active_days < 1
        ) {
          add("rules.active_days", "harus bilangan bulat positif", "positiveInteger");
        } else {
          rules.activeDays = rulesRaw.active_days;
        }
      }
      if (rulesRaw.idle_days !== undefined) {
        if (
          typeof rulesRaw.idle_days !== "number" ||
          !Number.isInteger(rulesRaw.idle_days) ||
          rulesRaw.idle_days < 1
        ) {
          add("rules.idle_days", "harus bilangan bulat positif", "positiveInteger");
        } else {
          rules.idleDays = rulesRaw.idle_days;
          if (rulesRaw.idle_days <= rules.activeDays) {
            add("rules.idle_days", "harus lebih besar dari active_days", "idleGreaterThanActive");
          }
        }
      } else if (rules.idleDays <= rules.activeDays) {
        add("rules.idle_days", "harus lebih besar dari active_days", "idleGreaterThanActive");
      }
      if (rulesRaw.min_size !== undefined) {
        try {
          rules.minSizeBytes = parseSize(rulesRaw.min_size);
        } catch {
          add("rules.min_size", "harus berupa ukuran yang valid", "invalidSize");
        }
      }
    }
  }

  // connections
  const connections: ConnectionConfig[] = [];
  if (data.connections === undefined) {
    add("connections", "wajib diisi dan berisi setidaknya satu koneksi", "connectionsRequired");
  } else if (!Array.isArray(data.connections)) {
    add("connections", "harus berupa daftar", "connectionsList");
  } else if (data.connections.length === 0) {
    add("connections", "harus berisi setidaknya satu koneksi", "connectionsRequired");
  } else {
    const names = new Set<string>();
      data.connections.forEach((raw, index) => {
        const base = `connections[${index}]`;
        if (!isRecord(raw)) {
          add(base, "harus berupa objek", "connectionObject");
          return;
        }

        let name = "";
        if (typeof raw.name !== "string" || !CONNECTION_NAME.test(raw.name)) {
          add(`${base}.name`, "harus berisi huruf kecil, angka, atau -", "nameFormat");
        } else if (names.has(raw.name)) {
          add(`${base}.name`, "harus unik", "nameUnique");
        } else {
          name = raw.name;
          names.add(name);
        }

        let type: ConnectionType = "postgres";
        if (raw.type !== "postgres" && raw.type !== "mysql") {
          add(`${base}.type`, "harus postgres atau mysql", "typePostgresMysql");
        } else {
          type = raw.type;
        }

        let url = "";
        if (typeof raw.url !== "string") {
          add(`${base}.url`, "harus berbentuk ${NAMA}", "urlShape");
        } else {
          const match = ENV_PLACEHOLDER.exec(raw.url);
          if (!match) {
            add(`${base}.url`, "harus berbentuk ${NAMA}", "urlShape");
          } else {
            const envName = match[1];
            const value = env[envName];
            if (typeof value !== "string" || !value.trim()) {
              add(`${base}.url`, `env ${envName} kosong atau tidak ada`, "envMissing", { env: envName });
            } else {
              url = value;
            }
          }
        }

        let capacityBytes: number | null = null;
        if (raw.capacity !== undefined) {
          try {
            capacityBytes = parseSize(raw.capacity);
          } catch {
            add(`${base}.capacity`, "harus berupa ukuran yang valid", "invalidSize");
          }
        }

        let thresholdBytes: number | null = null;
        if (raw.threshold !== undefined) {
          try {
            thresholdBytes = parseSize(raw.threshold);
          } catch {
            add(`${base}.threshold`, "harus berupa ukuran yang valid", "invalidSize");
          }
        }

        let nodeExporter: string | null = null;
        let mount: string | null = null;
        if (raw.mount !== undefined) {
          if (typeof raw.mount !== "string" || !raw.mount.trim()) {
            add(`${base}.mount`, "harus berupa teks", "textRequired");
          } else {
            mount = raw.mount;
          }
        }
        if (raw.node_exporter !== undefined && capacityBytes === null && raw.capacity === undefined) {
          if (typeof raw.node_exporter !== "string") {
            add(`${base}.node_exporter`, "harus berupa URL http atau https", "urlHttp");
          } else {
            try {
              const parsed = new URL(raw.node_exporter);
              if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
                add(`${base}.node_exporter`, "harus berupa URL http atau https", "urlHttp");
              } else {
                nodeExporter = raw.node_exporter;
              }
            } catch {
              add(`${base}.node_exporter`, "harus berupa URL http atau https", "urlHttp");
            }
          }
        }

        let excludeSchemas: string[] = [];
        if (raw.exclude_schemas !== undefined) {
          if (
            !Array.isArray(raw.exclude_schemas) ||
            raw.exclude_schemas.some((s) => typeof s !== "string")
          ) {
            add(`${base}.exclude_schemas`, "harus berupa daftar teks", "stringList");
          } else {
            excludeSchemas = raw.exclude_schemas as string[];
          }
        }

        connections.push({
          name,
          type,
          url,
          capacityBytes,
          thresholdBytes,
          nodeExporter,
          mount,
          excludeSchemas,
        });
    });
  }

  if (issues.length > 0) throw new ConfigError(issues);

  return {
    language,
    snapshotIntervalMs,
    allowedHosts,
    rules,
    connections,
  };
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  read: (file: string) => string = (file) => readFileSync(file, "utf8"),
): AppConfig {
  const file = configPath(env);
  let text: string;
  try {
    text = read(file);
  } catch (err) {
    const missing =
      typeof err === "object" &&
      err !== null &&
      (err as { code?: unknown }).code === "ENOENT";
    throw new ConfigError([
      {
        key: "HOUSEKEEPERS_CONFIG",
        line: 1,
        message: `tidak dapat membaca ${file}`,
        code: missing ? "configMissing" : "readConfigFailed",
        params: { file },
      },
    ]);
  }
  return parseConfigText(text, env);
}

/** Loads config without throwing; returns null when missing or invalid. */
export function tryLoadConfig(
  env: Record<string, string | undefined> = process.env,
): AppConfig | null {
  try {
    return loadConfig(env);
  } catch {
    return null;
  }
}

/**
 * Extra allowed Host names from housekeepers.yaml. Missing or invalid config
 * falls back to the built-in localhost defaults (never opens the app up).
 */
export function allowedHostsFromConfig(
  env: Record<string, string | undefined> = process.env,
): string[] {
  return tryLoadConfig(env)?.allowedHosts ?? [];
}
