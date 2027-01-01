import { expect, test } from "@playwright/test";

test.describe("M3 rework layar", () => {
  test("M3-R1 judul schema tidak menimpa nama table dan semua teks peta minimal 12px", async ({ page }) => {
    await page.goto("/?connection=toko-produksi&view=map");
    const salesTitle = page.locator('[data-schema-title="sales"]');
    await expect(salesTitle).toBeVisible();

    await expect
      .poll(async () =>
        page.evaluate(() => {
          const region = document.querySelector("[data-map-region]") as HTMLElement | null;
          const width = Number(region?.dataset.mapWidth ?? 0);
          return Math.abs(width - (region?.clientWidth ?? -1)) < 2;
        }),
      )
      .toBe(true);

    const geometry = await page.evaluate(() => {
      const region = document.querySelector("[data-map-region]") as HTMLElement;
      const regionRect = region.getBoundingClientRect();
      const titles = [...region.querySelectorAll<HTMLElement>("[data-schema-title]")].map((el) => ({
        schema: el.dataset.schemaTitle!,
        rect: el.getBoundingClientRect().toJSON() as DOMRect,
      }));
      const names = [...region.querySelectorAll<HTMLElement>('[data-map-box="table"] > span:first-child')].map(
        (el) => ({ text: el.textContent ?? "", rect: el.getBoundingClientRect().toJSON() as DOMRect }),
      );
      const fonts = [...region.querySelectorAll<HTMLElement>("span")].map((el) => ({
        text: el.textContent ?? "",
        size: parseFloat(getComputedStyle(el).fontSize),
      }));
      const ordersName = [...region.querySelectorAll<HTMLElement>('[data-map-box="table"] > span:first-child')]
        .find((el) => el.textContent === "orders");
      const ordersSize = ordersName?.nextElementSibling as HTMLElement | null;
      return {
        regionRect: { left: regionRect.left, top: regionRect.top, right: regionRect.right, bottom: regionRect.bottom },
        titles,
        names,
        fonts,
        ordersNameSize: ordersName ? parseFloat(getComputedStyle(ordersName).fontSize) : 0,
        ordersSizeSize: ordersSize ? parseFloat(getComputedStyle(ordersSize).fontSize) : 0,
      };
    });

    for (const name of geometry.names) {
      for (const title of geometry.titles) {
        const overlap =
          name.rect.left < title.rect.right &&
          name.rect.right > title.rect.left &&
          name.rect.top < title.rect.bottom &&
          name.rect.bottom > title.rect.top;
        expect(overlap, `${name.text} vs ${title.schema}`).toBe(false);
      }
    }
    for (const font of geometry.fonts) {
      expect(font.size, font.text).toBeGreaterThanOrEqual(12);
    }
    expect(geometry.ordersNameSize).toBeGreaterThan(12);
    expect(geometry.ordersSizeSize).toBeGreaterThanOrEqual(12);
  });
  test("M3-P1 luas tiap kotak dari DOM sebanding byte pada lebar 1280, 800, dan 500 px", async ({ page }) => {
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 800, height: 900 },
      { width: 500, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto("/?connection=toko-produksi&view=map");
      await expect(page.locator("[data-map-region]")).toBeVisible();
      await expect
        .poll(async () =>
          page.evaluate(() => {
            const region = document.querySelector("[data-map-region]") as HTMLElement | null;
            const width = Number(region?.dataset.mapWidth ?? 0);
            return Math.abs(width - (region?.clientWidth ?? -1)) < 2;
          }),
        )
        .toBe(true);
      const result = await page.evaluate(() => {
        const region = document.querySelector("[data-map-region]") as HTMLElement;
        const regionRect = region.getBoundingClientRect();
        const boxes = [...region.querySelectorAll<HTMLElement>("[data-map-box]")].map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            kind: el.dataset.mapBox,
            bytes: Number(el.dataset.bytes),
            area: rect.width * rect.height,
          };
        });
        return {
          totalArea: regionRect.width * regionRect.height,
          outerBytes: boxes.reduce((sum, box) => sum + box.bytes, 0),
          boxes,
        };
      });
      expect(result.boxes.length).toBeGreaterThan(3);
      const sumArea = result.boxes.reduce((sum, box) => sum + box.area, 0);
      expect(Math.abs(sumArea - result.totalArea) / result.totalArea).toBeLessThan(0.005);
      for (const box of result.boxes) {
        const expected = (box.bytes / result.outerBytes) * result.totalArea;
        expect(box.bytes, `${viewport.width} ${box.kind}`).toBeGreaterThan(0);
        expect(
          Math.abs(box.area - expected) / Math.max(expected, 1),
          `${viewport.width} ${box.kind} ${box.bytes}`,
        ).toBeLessThanOrEqual(0.01);
      }
    }
  });

  test("M3-R2 +N lain di schema diperbesar membuka Daftar tersaring", async ({ page }) => {
    await page.goto("/?connection=toko-produksi&view=map");
    await page.getByRole("button", { name: /^\+14 lain/ }).click();
    await expect(page).toHaveURL(/schema=sales/);
    await expect(page.getByRole("button", { name: "Semua schema" })).toBeVisible();
    await page.getByRole("button", { name: /^\+14 lain/ }).click();
    await expect(page).toHaveURL(/view=list/);
    await expect(page).toHaveURL(/schema=sales/);
    await expect(page.getByText("Tersaring ke schema sales")).toBeVisible();
    await expect(page.getByRole("link", { name: "sales.orders" })).toBeVisible();
    await expect(page.getByRole("link", { name: "crm.customers" })).toHaveCount(0);
    await expect(page.getByText(/Menampilkan 16 dari 16/)).toBeVisible();
    await page.getByRole("button", { name: "Semua schema" }).click();
    await expect(page).not.toHaveURL(/schema=sales/);
    await expect(page.getByRole("link", { name: "crm.customers" })).toBeVisible();
  });

});
