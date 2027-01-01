import { expect, test } from "@playwright/test";

test.describe("M3 alur peta", () => {
  test("M3-P3 klik table, kembali, perbesar schema, Esc", async ({ page }) => {
    await page.goto("/?connection=toko-produksi");
    await expect(page.getByRole("button", { name: /^sales\.orders / })).toBeVisible();

    await page.getByRole("button", { name: /^sales\.orders / }).click();
    await expect(page).toHaveURL(/table=\d+/);
    await expect(page.getByRole("heading", { name: "sales.orders" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^sales\.items / })).toBeVisible();

    await page.goBack();
    await expect(page).not.toHaveURL(/table=\d+/);
    await expect(page.getByText("Klik kotak untuk melihat detail table.")).toBeVisible();
    await expect(page.getByRole("button", { name: /^sales\.orders / })).toBeVisible();

    await page.getByRole("button", { name: /^\+14 lain/ }).click();
    await expect(page).toHaveURL(/schema=sales/);
    await expect(page.getByRole("button", { name: "Semua schema" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^sales\.orders / })).toBeVisible();
    await expect(page.getByRole("button", { name: /^sales\.other_00 / })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/schema=/);
    await expect(page.getByRole("button", { name: "Semua schema" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^sales\.orders / })).toBeVisible();
  });

  test("M3-P4 seluruh alur M3-P3 dengan keyboard saja dan fokus selalu terlihat", async ({ page }) => {
    await page.goto("/?connection=toko-produksi");
    await expect(page.getByRole("button", { name: /^sales\.orders / })).toBeVisible();

    const focusedLabel = async () =>
      page.evaluate(() => {
        const el = document.activeElement;
        if (!el) return "";
        return `${el.getAttribute("aria-label") ?? el.textContent ?? ""}`.trim();
      });

    const activeOutline = async () =>
      page.evaluate(() => {
        const el = document.activeElement;
        if (!el) return null;
        const style = getComputedStyle(el);
        return { width: style.outlineWidth, style: style.outlineStyle };
      });

    let reached = false;
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press("Tab");
      const label = await focusedLabel();
      if (label.startsWith("sales.orders ")) {
        reached = true;
        break;
      }
    }
    expect(reached).toBe(true);
    const boxOutline = await activeOutline();
    expect(boxOutline?.style).not.toBe("none");
    expect(parseFloat(boxOutline?.width ?? "0")).toBeGreaterThan(0);

    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/table=\d+/);
    await expect(page.getByRole("heading", { name: "sales.orders" })).toBeVisible();

    let backReached = false;
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press("Tab");
      if ((await focusedLabel()).includes("Kembali")) {
        backReached = true;
        break;
      }
    }
    expect(backReached).toBe(true);
    const backOutline = await activeOutline();
    expect(backOutline?.style).not.toBe("none");
    expect(parseFloat(backOutline?.width ?? "0")).toBeGreaterThan(0);
    await page.keyboard.press("Enter");
    await expect(page).not.toHaveURL(/table=\d+/);

    let otherReached = false;
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press("Tab");
      if ((await focusedLabel()).startsWith("+14 lain")) {
        otherReached = true;
        break;
      }
    }
    expect(otherReached).toBe(true);
    const otherOutline = await activeOutline();
    expect(otherOutline?.style).not.toBe("none");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/schema=sales/);
    await expect(page.getByRole("button", { name: "Semua schema" })).toBeVisible();

    await expect
      .poll(async () => (await activeOutline())?.style ?? "none")
      .not.toBe("none");
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/schema=/);
  });

  test("M3-P6 ganti bahasa mengganti semua teks tanpa kunci mentah", async ({ page }) => {
    await page.goto("/?connection=toko-produksi");
    await expect(page.getByRole("button", { name: "Peta" })).toBeVisible();
    await expect(page.getByText("? belum cukup data").first()).toBeVisible();
    await expect(page.getByText("Klik kotak untuk melihat detail table.")).toBeVisible();

    await page.getByRole("button", { name: "EN" }).click();
    await expect(page.getByRole("button", { name: "Map" })).toBeVisible();
    await expect(page.getByRole("button", { name: "List" })).toBeVisible();
    await expect(page.getByText("? not enough data yet").first()).toBeVisible();
    await expect(page.getByText("Click a box to see table details.")).toBeVisible();
    await expect(page.getByText("● active")).toBeVisible();
    await expect(page.getByText("◐ rarely read")).toBeVisible();
    await expect(page.getByText("○ no reads seen")).toBeVisible();

    await page.getByRole("button", { name: /^sales\.orders / }).click();
    await expect(page.getByRole("heading", { name: "sales.orders" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Number sources" })).toBeVisible();
    await page.getByRole("button", { name: "Number sources" }).click();
    await expect(page.getByText(/pg_stat_user_tables/)).toBeVisible();

    const body = await page.locator("body").innerText();
    expect(body).not.toMatch(/\b(?:nav|detail|status|list|map|summary|time)\.\w+/);
    expect(body).not.toContain("Peta");
    expect(body).not.toContain("Daftar");
    expect(body).not.toContain("belum cukup data");
    expect(body).not.toContain("{");
  });

  test("M3-N1 nama table <b> tampil sebagai teks", async ({ page }) => {
    await page.goto("/?connection=toko-produksi&view=list");
    await expect(page.getByRole("link", { name: "crm.<b>" })).toBeVisible();
    expect(await page.locator("tr b, a b").count()).toBe(0);

    await page.getByRole("link", { name: "crm.<b>" }).click();
    await expect(page.getByRole("heading", { name: "crm.<b>" })).toBeVisible();
    expect(await page.locator("aside b").count()).toBe(0);
    expect(await page.locator("aside").innerText()).toContain("crm.<b>");
    expect(await page.locator("aside").innerText()).toContain("tidak tersedia");
  });
});
