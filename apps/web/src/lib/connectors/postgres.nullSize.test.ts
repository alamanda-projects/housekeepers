import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  tables: [] as Array<Record<string, unknown>>,
}));

vi.mock("postgres", () => ({
  default: () => ({
    unsafe: async (query: string) => {
      if (query.includes("pg_database_size")) {
        return [
          {
            database_bytes: 312_000_000_000,
            stats_reset: null,
            started_at: null,
            in_recovery: false,
            version: "16.0",
          },
        ];
      }
      return state.tables;
    },
    end: async () => {},
  }),
}));

import { createPostgresConnector } from "./postgres";

function row(overrides: Record<string, unknown>) {
  return {
    schema_name: "sales",
    table_name: "orders",
    source_id: "1",
    kind: "table",
    partitions: 0,
    data_bytes: 100,
    index_bytes: 20,
    row_estimate: 5,
    reads_total: 1,
    writes_total: 2,
    last_read_at: null,
    ...overrides,
  };
}

describe("konektor PostgreSQL ukuran null", () => {
  it("M1-R5 melewati table dengan ukuran data atau index null, bukan mencatat 0 byte", async () => {
    state.tables = [
      row({ table_name: "orders" }),
      row({
        table_name: "dihapus",
        data_bytes: null,
        index_bytes: null,
        row_estimate: 0,
        reads_total: 0,
        writes_total: 0,
      }),
      row({
        table_name: "index_null",
        index_bytes: null,
        row_estimate: 0,
        reads_total: 0,
        writes_total: 0,
      }),
    ];

    const reading = await createPostgresConnector(
      "postgresql://user:pass@127.0.0.1:1/db",
    ).collect(AbortSignal.timeout(1_000));

    expect(reading.tables.map((table) => table.name)).toEqual(["orders"]);
    expect(reading.tables[0]).toMatchObject({ dataBytes: 100, indexBytes: 20 });
  });
});
