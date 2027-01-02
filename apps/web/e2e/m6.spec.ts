import { expect, test } from "@playwright/test";

test.describe("M6 MySQL", () => {
  test("M6-P3 PostgreSQL dan MySQL bersamaan: keduanya di pilihan koneksi dan satuan masing-masing benar", async ({
    page,
  }) => {
    await page.goto("/?connection=erp&view=list");
    const selector = page.getByLabel("Koneksi");
    await expect(selector.locator("option")).toHaveCount(7);
    await expect(selector.locator("option", { hasText: "toko-produksi" })).toHaveCount(1);
    await expect(selector.locator("option", { hasText: "erp" })).toHaveCount(1);

    await page.getByRole("link", { name: "sales.orders" }).click();
    await page.getByRole("button", { name: "Sumber angka" }).click();
    const aside = page.locator("aside");
    await expect(aside).toContainText("baris untuk baca dan tulis");
    await expect(aside).toContainText("information_schema.TABLES");
    await expect(aside).toContainText("table_io_waits_summary_by_table");
    await expect(aside).toContainText("table kosong");
    await expect(aside).toContainText("pemeriksaan FK");
    await expect(aside).toContainText("schema sistem");
    await expect(aside).not.toContainText("pg_class");
    await expect(aside).not.toContainText("pg_stat_user_tables");
    await expect(aside).not.toContainText("reltuples");

    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/connections/toko-produksi/overview") &&
          response.ok(),
      ),
      selector.selectOption("toko-produksi"),
    ]);
    await expect(page).toHaveURL(/connection=toko-produksi/);
    await page.getByRole("link", { name: "sales.orders" }).click();
    await page.getByRole("button", { name: "Sumber angka" }).click();
    await expect(page.locator("aside")).toContainText("scan untuk baca");
    await expect(page.locator("aside")).toContainText("pg_class");
  });
});
