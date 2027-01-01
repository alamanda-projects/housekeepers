// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ConfigErrorView from "./ConfigErrorView";

afterEach(() => {
  cleanup();
  document.documentElement.lang = "id";
});

describe("halaman kesalahan konfigurasi (M3-R9)", () => {
  it("M3-R9 pesan mengikuti bahasa pilihan dan atribut lang ikut berganti", () => {
    render(
      <ConfigErrorView
        issues={[
          {
            key: "language",
            line: 1,
            message: "harus id atau en",
            code: "invalidLanguage",
          },
          {
            key: "connections[0].url",
            line: 4,
            message: "env TOKO_DB_URL kosong atau tidak ada",
            code: "envMissing",
            params: { env: "TOKO_DB_URL" },
          },
        ]}
        locale="id"
      />,
    );
    expect(screen.getByText("Konfigurasi salah")).toBeTruthy();
    expect(screen.getByText(/harus id atau en/)).toBeTruthy();
    expect(screen.getByText(/env TOKO_DB_URL kosong atau tidak ada/)).toBeTruthy();
    expect(document.documentElement.lang).toBe("id");

    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(screen.getByText("Configuration is invalid")).toBeTruthy();
    expect(screen.getByText(/must be id or en/)).toBeTruthy();
    expect(screen.getByText(/env variable TOKO_DB_URL is empty or missing/)).toBeTruthy();
    expect(screen.queryByText(/harus id atau en/)).toBeNull();
    expect(document.documentElement.lang).toBe("en");

    fireEvent.click(screen.getByRole("button", { name: "ID" }));
    expect(screen.getByText(/harus id atau en/)).toBeTruthy();
    expect(document.documentElement.lang).toBe("id");
  });
});
