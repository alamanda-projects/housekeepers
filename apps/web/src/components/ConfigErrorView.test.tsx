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

  it("M7-N2 pesan konfigurasi belum ada menampilkan isi minimal housekeepers.yaml dan .env dalam dua bahasa", () => {
    const { container } = render(
      <ConfigErrorView
        issues={[
          {
            key: "HOUSEKEEPERS_CONFIG",
            line: 1,
            message: "tidak dapat membaca /config/housekeepers.yaml",
            code: "configMissing",
            params: { file: "/config/housekeepers.yaml" },
          },
        ]}
        locale="id"
      />,
    );
    expect(screen.getByText("housekeepers belum dikonfigurasi")).toBeTruthy();
    expect(screen.getByText(/Di folder yang sama dengan docker-compose\.yml/)).toBeTruthy();
    expect(screen.getByText(/Langkah lengkap ada di README, bagian "Run from an empty folder"/)).toBeTruthy();
    const yaml = container.querySelector("[data-setup-yaml]")?.textContent ?? "";
    expect(yaml).toContain("connections:");
    expect(yaml).toContain("url: ${MY_DB_URL}");
    const env = container.querySelector("[data-setup-env]")?.textContent ?? "";
    expect(env).toContain("MY_DB_URL=postgresql://");
    expect(container.textContent).toContain("/config/housekeepers.yaml");
    expect(container.textContent).not.toContain("housekeepers.example.yaml");
    expect(container.textContent).not.toContain("Run with Docker");
    expect(screen.queryByText("Konfigurasi salah")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(screen.getByText("housekeepers is not configured yet")).toBeTruthy();
    expect(screen.getByText(/In the same folder as docker-compose\.yml, create these two files/)).toBeTruthy();
    expect(screen.getByText(/Full steps are in the README, section "Run from an empty folder"/)).toBeTruthy();
    const yamlEn = container.querySelector("[data-setup-yaml]")?.textContent ?? "";
    expect(yamlEn).toContain("url: ${MY_DB_URL}");
    const envEn = container.querySelector("[data-setup-env]")?.textContent ?? "";
    expect(envEn).toContain("MY_DB_URL=postgresql://");
    expect(container.textContent).toContain("/config/housekeepers.yaml");
    expect(container.textContent).not.toContain("housekeepers.example.yaml");
    expect(container.textContent).not.toContain("Run with Docker");
  });
});
