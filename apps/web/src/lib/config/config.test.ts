import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ConfigError,
  configPath,
  databaseFile,
  dataDir,
  loadConfig,
  parseConfigText,
  type AppConfig,
} from "./config";

const repoRoot = fileURLToPath(new URL("../../../../../", import.meta.url));

const minimal = `connections:
  - name: toko
    type: postgres
    url: \${TOKO_DB_URL}
`;

const env = { TOKO_DB_URL: "postgresql://ro:pw@127.0.0.1:55414/housekeepers" };

function issues(text: string, extraEnv: Record<string, string | undefined> = {}) {
  try {
    parseConfigText(text, { ...env, ...extraEnv });
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return (err as ConfigError).issues.map((issue) => ({
      key: issue.key,
      line: issue.line,
      message: issue.message,
    }));
  }
  throw new Error("seharusnya gagal");
}

function errorText(text: string, extraEnv: Record<string, string | undefined> = {}) {
  try {
    parseConfigText(text, { ...env, ...extraEnv });
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error("seharusnya gagal");
}

describe("pembaca konfigurasi", () => {
  it("M1-L1 memakai nilai bawaan bila kunci opsional tidak diisi", () => {
    const config = parseConfigText(minimal, env);

    expect(config).toMatchObject({
      language: "en",
      snapshotIntervalMs: 900_000,
      allowedHosts: [],
      rules: { activeDays: 7, idleDays: 90, minSizeBytes: 1_000_000_000 },
    });
    expect(config.connections).toEqual([
      {
        name: "toko",
        type: "postgres",
        url: env.TOKO_DB_URL,
        capacityBytes: null,
        thresholdBytes: null,
        nodeExporter: null,
        mount: null,
        excludeSchemas: [],
      },
    ]);
  });

  it("M1-L1 membaca semua kunci yang diisi", () => {
    const config = parseConfigText(
      `language: id
snapshot_interval: 30m
allowed_hosts: [peta.contoh.id, "10.0.0.5:3200"]
rules:
  active_days: 3
  idle_days: 30
  min_size: 500MB
connections:
  - name: toko-produksi
    type: postgres
    url: \${TOKO_DB_URL}
    capacity: 500GB
    threshold: 400GB
    node_exporter: http://10.0.0.4:9100/metrics
    exclude_schemas: [tmp, staging]
  - name: erp
    type: mysql
    url: \${ERP_DB_URL}
    node_exporter: https://erp.example/metrics
    mount: /var/lib/mysql
`,
      { ...env, ERP_DB_URL: "mysql://ro:pw@127.0.0.1:53306/erp" },
    );

    expect(config.language).toBe("id");
    expect(config.snapshotIntervalMs).toBe(1_800_000);
    expect(config.allowedHosts).toEqual(["peta.contoh.id", "10.0.0.5:3200"]);
    expect(config.rules).toEqual({
      activeDays: 3,
      idleDays: 30,
      minSizeBytes: 500_000_000,
    });
    // node_exporter diabaikan bila capacity diisi.
    expect(config.connections[0]).toMatchObject({
      name: "toko-produksi",
      capacityBytes: 500_000_000_000,
      thresholdBytes: 400_000_000_000,
      nodeExporter: null,
      excludeSchemas: ["tmp", "staging"],
    });
    expect(config.connections[1]).toMatchObject({
      name: "erp",
      type: "mysql",
      nodeExporter: "https://erp.example/metrics",
      mount: "/var/lib/mysql",
    });
  });

  it("M1-P6 housekeepers.example.yaml lolos validasi dengan .env.example", () => {
    const yaml = readFileSync(join(repoRoot, "housekeepers.example.yaml"), "utf8");
    const dotenv = readFileSync(join(repoRoot, ".env.example"), "utf8");
    const envFromExample = Object.fromEntries(
      dotenv
        .split(/\r?\n/)
        .filter((line) => line && !line.startsWith("#") && line.includes("="))
        .map((line) => {
          const i = line.indexOf("=");
          return [line.slice(0, i), line.slice(i + 1)];
        }),
    );

    const config = parseConfigText(yaml, envFromExample);
    expect(config.language).toBe("id");
    expect(config.connections.map((c) => c.name)).toEqual(["toko-produksi", "erp"]);
    expect(config.connections[0].capacityBytes).toBe(500_000_000_000);
    expect(config.connections[1].excludeSchemas).toEqual(["tmp"]);
    expect(envFromExample).toHaveProperty("TOKO_DB_URL");
    expect(envFromExample).toHaveProperty("ERP_DB_URL");
  });

  it("M1-L1 menentukan lokasi konfigurasi dan data dari env", () => {
    expect(configPath({})).toBe("/config/housekeepers.yaml");
    expect(configPath({ HOUSEKEEPERS_CONFIG: "/tmp/x.yaml" })).toBe("/tmp/x.yaml");
    expect(dataDir({})).toBe("/data");
    expect(dataDir({ HOUSEKEEPERS_DATA: "/tmp/data" })).toBe("/tmp/data");
    expect(databaseFile({ HOUSEKEEPERS_DATA: "/tmp/data" })).toBe(
      join("/tmp/data", "housekeepers.db"),
    );
  });

  it("M7-N2 berkas konfigurasi yang tidak ada ditandai configMissing", () => {
    const missing = () => {
      const err = new Error("missing") as NodeJS.ErrnoException;
      err.code = "ENOENT";
      return err;
    };
    let caught: ConfigError | null = null;
    try {
      loadConfig({ HOUSEKEEPERS_CONFIG: "/config/housekeepers.yaml" }, () => {
        throw missing();
      });
    } catch (err) {
      caught = err as ConfigError;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect(caught?.issues[0]).toMatchObject({
      key: "HOUSEKEEPERS_CONFIG",
      code: "configMissing",
      params: { file: "/config/housekeepers.yaml" },
    });

    let other: ConfigError | null = null;
    try {
      loadConfig({ HOUSEKEEPERS_CONFIG: "/config/housekeepers.yaml" }, () => {
        throw new Error("permission denied");
      });
    } catch (err) {
      other = err as ConfigError;
    }
    expect(other?.issues[0]?.code).toBe("readConfigFailed");
  });
});

describe("validasi konfigurasi", () => {
  it("M1-N6 menolak kunci salah ketik dengan kunci dan baris, tanpa nilainya", () => {
    const text = `language: en
snapshott_interval: rahasia-nilai-123
connections:
  - name: toko
    type: postgres
    url: \${TOKO_DB_URL}
`;
    const found = issues(text);
    const target = found.find((i) => i.key.includes("snapshott_interval"));
    expect(target).toBeDefined();
    expect(target?.line).toBe(2);
    expect(errorText(text)).not.toContain("rahasia-nilai-123");
  });

  it("M1-N6 menolak kunci tidak dikenal di dalam connections dan rules", () => {
    const nested = issues(`rules:
  active_days: 7
  idle_day: 90
connections:
  - name: toko
    type: postgres
    url: \${TOKO_DB_URL}
    kapasitas: 500GB
`);
    expect(nested.some((i) => i.key === "rules.idle_day" && i.line === 3)).toBe(true);
    expect(nested.some((i) => i.key === "connections[0].kapasitas" && i.line === 8)).toBe(
      true,
    );
  });

  it("M1-R3 kunci salah ketik bernilai blok menunjuk baris kuncinya", () => {
    const text = `language: en
connections:
  - name: toko
    type: postgres
    url: \${TOKO_DB_URL}
conections:
  - name: lain
    type: postgres
    url: \${TOKO_DB_URL}
`;
    const target = issues(text).find((i) => i.key === "conections");
    expect(target).toBeDefined();
    expect(target?.line).toBe(6);
    expect(errorText(text)).not.toContain("lain");
  });

  it("M1-R3 kunci ganda dan YAML rusak menunjuk baris kesalahannya", () => {
    const duplicate = `language: en
language: id
connections:
  - name: toko
    type: postgres
    url: \${TOKO_DB_URL}
`;
    expect(issues(duplicate)).toContainEqual(
      expect.objectContaining({ key: "yaml", line: 2 }),
    );

    const broken = `language: en
snapshot_interval: 15m
connections: [rahasia-yaml
`;
    const message = errorText(broken);
    expect(message).toContain("baris 3");
    expect(message).not.toContain("rahasia-yaml");
  });

  it("M1-N6 menolak ${…} yang kosong atau env tidak ada tanpa membocorkan nilai", () => {
    const missing = `connections:
  - name: toko
    type: postgres
    url: \${TOKO_DB_URL}
`;
    const text = errorText(missing, { TOKO_DB_URL: undefined });
    expect(text).toContain("connections[0].url");
    expect(text).toContain("4");
    expect(text).not.toContain(env.TOKO_DB_URL);

    const empty = errorText(minimal, { TOKO_DB_URL: "   " });
    expect(empty).toContain("connections[0].url");
    expect(empty).not.toContain("postgresql://");
  });

  it("M1-N6 menolak URL yang ditulis langsung di YAML tanpa menyebut nilainya", () => {
    const secretUrl = "postgresql://rahasia_user:rahasia_pass@rahasia-host:5432/db";
    const text = `connections:
  - name: toko
    type: postgres
    url: ${secretUrl}
`;
    const message = errorText(text, {});
    expect(message).toContain("connections[0].url");
    expect(message).toContain("4");
    expect(message).not.toContain("rahasia_user");
    expect(message).not.toContain("rahasia_pass");
    expect(message).not.toContain("rahasia-host");
    expect(message).not.toContain(secretUrl);
  });

  it("M1-L1 menolak snapshot_interval di luar 5m sampai 24h", () => {
    for (const value of ["4m", "25h", "0m"]) {
      const text = `snapshot_interval: ${value}\n${minimal}`;
      const found = issues(text);
      expect(found.some((i) => i.key === "snapshot_interval" && i.line === 1)).toBe(true);
      expect(errorText(text)).not.toContain(value);
    }
    const ok5m = parseConfigText(`snapshot_interval: 5m\n${minimal}`, env);
    expect(ok5m.snapshotIntervalMs).toBe(300_000);
    const ok24h = parseConfigText(`snapshot_interval: 24h\n${minimal}`, env);
    expect(ok24h.snapshotIntervalMs).toBe(86_400_000);
  });

  it("M1-L1 menolak idle_days yang tidak lebih besar dari active_days", () => {
    const text = `rules:
  active_days: 90
  idle_days: 90
${minimal}`;
    const found = issues(text);
    expect(found.some((i) => i.key === "rules.idle_days")).toBe(true);
  });

  it("M1-R4 menolak konfigurasi tanpa connections atau connections kosong", () => {
    expect(issues("language: en\n").some((i) => i.key === "connections")).toBe(true);
    expect(issues("connections: []\n").some((i) => i.key === "connections")).toBe(true);
    const message = errorText("language: en\n");
    expect(message).toContain("connections");
  });

  it("M1-L1 memvalidasi name, type, url, dan duplikat koneksi", () => {
    const cases: Array<[string, string]> = [
      [`connections:\n  - type: postgres\n    url: \${TOKO_DB_URL}\n`, "name"],
      [`connections:\n  - name: Toko\n    type: postgres\n    url: \${TOKO_DB_URL}\n`, "name"],
      [`connections:\n  - name: toko\n    type: oracle\n    url: \${TOKO_DB_URL}\n`, "type"],
      [`connections:\n  - name: toko\n    url: \${TOKO_DB_URL}\n`, "type"],
      [`${minimal}  - name: toko\n    type: postgres\n    url: \${TOKO_DB_URL}\n`, "name"],
    ];
    for (const [text, keyPart] of cases) {
      const found = issues(text);
      expect(found.some((i) => i.key.includes(keyPart)), text).toBe(true);
    }
  });

  it("M1-L1 memvalidasi language, ukuran, dan node_exporter", () => {
    expect(issues(`language: fr\n${minimal}`).some((i) => i.key === "language")).toBe(true);
    expect(
      issues(`rules:\n  min_size: 9999999999999999999GB\n${minimal}`).some((i) =>
        i.key === "rules.min_size",
      ),
    ).toBe(true);
    expect(
      issues(
        `connections:\n  - name: toko\n    type: postgres\n    url: \${TOKO_DB_URL}\n    node_exporter: ftp://host/metrics\n`,
      ).some((i) => i.key === "connections[0].node_exporter"),
    ).toBe(true);
    expect(
      issues(
        `connections:\n  - name: toko\n    type: postgres\n    url: \${TOKO_DB_URL}\n    exclude_schemas: tmp\n`,
      ).some((i) => i.key === "connections[0].exclude_schemas"),
    ).toBe(true);
  });

  it("M1-L1 tidak mencantumkan nilai rahasia di pesan error ukuran atau tipe", () => {
    const message = errorText(`snapshot_interval: rahasia-durasi\n${minimal}`);
    expect(message).toContain("snapshot_interval");
    expect(message).toContain("1");
    expect(message).not.toContain("rahasia-durasi");
  });

  it("M1-L1 menolak YAML yang rusak dengan baris tanpa isi", () => {
    const message = errorText(`connections: [rahasia-yaml\n`);
    expect(message).toMatch(/baris \d+/);
    expect(message).not.toContain("rahasia-yaml");
  });

  it("M1-L1 hasil parse tidak menyimpan URL koneksi di field env", () => {
    const config: AppConfig = parseConfigText(minimal, env);
    expect(JSON.stringify(config)).not.toContain("TOKO_DB_URL}");
    expect(config.connections[0].url).toBe(env.TOKO_DB_URL);
  });
});
