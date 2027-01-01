import { expect, test } from "@playwright/test";

test.describe("M5 perlu perhatian", () => {
  test("M5-P1 data contoh 240 hari menampilkan lima butir dengan urutan wireframe", async ({ page }) => {
    await page.goto("/?connection=contoh&view=map");
    const panel = page.locator("[data-needs-attention]");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("heading", { name: "Perlu perhatian" })).toBeVisible();
    const items = panel.locator("[data-attention-item]");
    await expect(items).toHaveCount(5);
    const texts = await items.allInnerTexts();
    expect(texts[0]).toContain("audit_2023");
    expect(texts[0]).toContain("84 GB");
    expect(texts[0]).toContain("tidak terbaca 210 hari");
    expect(texts[0]).toContain("Dibaca 210 hari lalu");
    expect(texts[0]).toContain("Diamati 240 hari");
    expect(texts[1]).toContain("orders");
    expect(texts[1]).toContain("+22 GB/30 hari");
    expect(texts[1]).toContain("tumbuh paling cepat");
    expect(texts[1]).toContain("30 hari lalu 74 GB, sekarang 96 GB");
    expect(texts[2]).toContain("items");
    expect(texts[2]).toContain("+11 GB/30 hari");
    expect(texts[2]).toContain("tumbuh cepat");
    expect(texts[3]).toContain("customers_old");
    expect(texts[3]).toContain("5 GB");
    expect(texts[3]).toContain("tidak terbaca 95 hari");
    expect(texts[4]).toContain("log_c");
    expect(texts[4]).toContain("2,7 GB");
    expect(texts[4]).toContain("tidak terbaca > 240 hari");
    await expect(panel.getByRole("button", { name: "Lihat semua" })).toBeVisible();
  });

  test("M5-P2 filter meredupkan peta, menyaring daftar, jumlah sama, URL dan tombol kembali", async ({ page }) => {
    await page.goto("/?connection=contoh&view=map");
    await expect(page.getByRole("button", { name: "Semua 26" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Tidak terlihat dipakai 3" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Tumbuh cepat 2" })).toBeVisible();

    await page.getByRole("button", { name: "Tidak terlihat dipakai 3" }).click();
    await expect(page).toHaveURL(/filter=noReads/);
    await expect(page.getByRole("button", { name: "Tidak terlihat dipakai 3" })).toHaveAttribute("aria-pressed", "true");

    const mapMatching = async () =>
      page.evaluate(() => {
        const map = document.querySelector("[data-map-region]") as HTMLElement;
        let count = 0;
        for (const box of [...map.querySelectorAll<HTMLElement>("[data-map-box]")]) {
          if (box.dataset.filterMatch !== "true") continue;
          if (box.dataset.mapBox === "table") count += 1;
          if (box.dataset.mapBox === "other") {
            count += Number(box.dataset.filterMatchingCount ?? 0);
          }
        }
        return count;
      });
    expect(await mapMatching()).toBe(3);
    await expect(page.locator('[data-map-box="other"][data-schema="crm"][data-filter-match="true"]')).toBeVisible();
    const crmOtherLabel = await page
      .locator('[data-map-box="other"][data-schema="crm"]')
      .getAttribute("aria-label");
    expect(crmOtherLabel).toContain("1 cocok");

    await page.getByRole("button", { name: "Daftar" }).click();
    await expect(page).toHaveURL(/view=list/);
    await expect(page).toHaveURL(/filter=noReads/);
    await expect(page.getByRole("link", { name: "logs.audit_2023" })).toBeVisible();
    await expect(page.getByRole("link", { name: "crm.customers_old" })).toBeVisible();
    await expect(page.getByRole("link", { name: "logs.log_c" })).toBeVisible();
    await expect(page.getByRole("link", { name: "sales.orders" })).toHaveCount(0);
    await expect(page.getByText(/Menampilkan 3 dari 26/)).toBeVisible();

    await page.getByRole("button", { name: "Tumbuh cepat 2" }).click();
    await expect(page).toHaveURL(/filter=growingFast/);
    await expect(page.getByRole("link", { name: "sales.orders" })).toBeVisible();
    await expect(page.getByRole("link", { name: "sales.items" })).toBeVisible();
    await expect(page.getByText(/Menampilkan 2 dari 26/)).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/filter=noReads/);
    await expect(page.getByRole("button", { name: "Tidak terlihat dipakai 3" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/Menampilkan 3 dari 26/)).toBeVisible();

    await page.goto("/?connection=contoh&view=list&filter=asing");
    await expect(page.getByRole("button", { name: "Semua 26" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/Menampilkan 26 dari 26/)).toBeVisible();
  });

  test("M5-P2 Lihat semua membuka Daftar semua butir perlu perhatian", async ({ page }) => {
    await page.goto("/?connection=contoh&view=map");
    await page.getByRole("button", { name: "Lihat semua" }).click();
    await expect(page).toHaveURL(/view=list/);
    await expect(page).toHaveURL(/attention=all/);
    const rows = page.locator("[data-attention-row]");
    await expect(rows).toHaveCount(5);
    const texts = await rows.allInnerTexts();
    expect(texts[0]).toContain("audit_2023");
    expect(texts[1]).toContain("orders");
    expect(texts[4]).toContain("log_c");
    await rows.nth(0).getByRole("link").click();
    await expect(page.getByRole("heading", { name: "logs.audit_2023" })).toBeVisible();
  });

  test("M5-P3 table tidak dibaca tetapi masih ditulis memakai keterangan masih ditulis", async ({ page }) => {
    await page.goto("/?connection=fixture&view=map");
    const items = page.locator("[data-needs-attention] [data-attention-item]");
    await expect(items).toHaveCount(5);
    const oldCustomerText = await items.nth(4).innerText();
    expect(oldCustomerText).toContain("pelanggan_lama");
    expect(oldCustomerText).toContain("masih ditulis");
    const auditText = await items.nth(0).innerText();
    expect(auditText).not.toContain("masih ditulis");
    expect(auditText).toContain("tidak terbaca 210 hari");
  });

  test("M5-L2 Lihat semua memuat butir keenam dan seterusnya dengan urutan byte terlibat yang sama", async ({ page }) => {
    await page.goto("/?connection=fixture&view=map");
    await page.getByRole("button", { name: "Lihat semua" }).click();
    await expect(page).toHaveURL(/attention=all/);
    const rows = page.locator("[data-attention-row]");
    await expect(rows).toHaveCount(12);
    const order = await rows.evaluateAll((elements) =>
      elements.map((element) => element.querySelector("a")?.textContent ?? ""),
    );
    expect(order).toEqual([
      "contoh.audit_lama",
      "contoh.pesanan",
      "contoh.item",
      "contoh.gabungan",
      "contoh.pelanggan_lama",
      "alpha.seri",
      "zeta.seri",
      "contoh.log_c",
      "contoh.tanpa_pembanding",
      "contoh.tanpa_hitung",
      "contoh.ambang_tumbuh",
      "contoh.batas_tepat",
    ]);
    const sixth = rows.nth(5);
    await expect(sixth).toContainText("alpha.seri");
    await expect(rows.nth(10)).toContainText("tumbuh cepat");
    await expect(rows.filter({ hasText: "contoh.gabungan" })).toContainText("tidak terbaca 195 hari");
    await expect(rows.filter({ hasText: "contoh.gabungan" })).toContainText("tumbuh cepat");
    await expect(rows.filter({ hasText: "contoh.pelanggan_lama" })).toContainText("masih ditulis");
    await sixth.getByRole("link").click();
    await expect(page.getByRole("heading", { name: "alpha.seri" })).toBeVisible();
  });

  test("M5-L2 lebar 390 px: filter dan panel tetap bisa dipakai", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?connection=contoh");
    await expect(page.getByRole("button", { name: "Semua 26" })).toBeVisible();
    await page.getByRole("button", { name: "Tumbuh cepat 2" }).click();
    await expect(page).toHaveURL(/filter=growingFast/);
    await expect(page.getByRole("link", { name: "sales.orders" })).toBeVisible();
    const panel = page.locator("[data-needs-attention]");
    await expect(panel).toBeVisible();
    await panel.locator('[data-attention-item]').first().scrollIntoViewIfNeeded();
    await expect(panel.locator('[data-attention-item]').first()).toBeVisible();
    await panel.locator('[data-attention-item]').nth(1).click();
    await expect(page.getByRole("heading", { name: "sales.orders" })).toBeVisible();
    await expect(page.getByRole("button", { name: "< Kembali" })).toBeVisible();
  });
});
