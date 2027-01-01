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
});
