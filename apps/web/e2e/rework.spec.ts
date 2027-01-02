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
      const names = [...region.querySelectorAll<HTMLElement>('[data-map-box="table"] [data-box-line="name"]')].map(
        (el) => ({ text: el.textContent ?? "", rect: el.getBoundingClientRect().toJSON() as DOMRect }),
      );
      const fonts = [...region.querySelectorAll<HTMLElement>("span")].map((el) => ({
        text: el.textContent ?? "",
        size: parseFloat(getComputedStyle(el).fontSize),
      }));
      const ordersName = [...region.querySelectorAll<HTMLElement>('[data-map-box="table"] [data-box-line="name"]')]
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
      expect(new Set(result.boxes.map((box) => box.kind))).toEqual(
        new Set(["table", "other", "category"]),
      );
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

  test("M3-R3 database jauh lebih kecil dari kapasitas: persen <1, pemilih schema, legenda, dan geometri kotak", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/?connection=kecil&view=map");
    await expect(page.getByText(/terpakai \(<1%\)/)).toBeVisible();
    const region = page.locator("[data-map-region]");
    await expect(region).toBeVisible();
    const legend = page.locator("[data-map-legend]");
    await expect(legend).toBeVisible();
    await expect(legend).toContainText("sistem dan lainnya");
    await expect(legend).toContainText("kosong");
    await expect(legend).toContainText("0,2 GB");
    await expect(legend).toContainText("500 GB");

    const geometry = await page.evaluate(() => {
      const map = document.querySelector("[data-map-region]") as HTMLElement;
      const frame = map.parentElement as HTMLElement;
      const mapRect = map.getBoundingClientRect();
      const frameRect = frame.getBoundingClientRect();
      const boxes = [...map.querySelectorAll<HTMLElement>("[data-map-box]")].map((el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          kind: el.dataset.mapBox,
          boxSizing: style.boxSizing,
          width: rect.width,
          height: rect.height,
          within:
            rect.left >= mapRect.left - 0.5 &&
            rect.top >= mapRect.top - 0.5 &&
            rect.right <= mapRect.right + 0.5 &&
            rect.bottom <= mapRect.bottom + 0.5,
        };
      });
      return {
        frameBorder: frameRect.width - mapRect.width,
        boxes,
        mapWidth: mapRect.width,
        mapHeight: mapRect.height,
      };
    });
    expect(geometry.frameBorder).toBeGreaterThan(0);
    for (const box of geometry.boxes) {
      expect(box.boxSizing).toBe("border-box");
      expect(box.within).toBe(true);
      expect(box.width).toBeLessThanOrEqual(geometry.mapWidth + 0.5);
      expect(box.height).toBeLessThanOrEqual(geometry.mapHeight + 0.5);
    }

    const selector = page.getByLabel("Schema");
    await expect(selector).toBeVisible();
    await selector.focus();
    await expect(selector).toBeFocused();
    await selector.selectOption("sales");
    await expect(page).toHaveURL(/schema=sales/);
    await expect(page.getByRole("button", { name: "Semua schema" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^sales\.orders / })).toBeVisible();
  });

  test("M3-R4 Kembali dan Esc menutup panel tanpa mengubah tampilan, riwayat browser tetap mengikuti riwayat", async ({ page }) => {
    await page.goto("/?connection=toko-produksi&view=map");
    await page.getByRole("button", { name: /^sales\.orders / }).click();
    await expect(page.getByRole("heading", { name: "sales.orders" })).toBeVisible();
    await page.getByRole("button", { name: /^sales\.items / }).click();
    await expect(page.getByRole("heading", { name: "sales.items" })).toBeVisible();
    await page.getByRole("button", { name: "< Kembali" }).click();
    await expect(page).not.toHaveURL(/table=\d+/);
    await expect(page.getByRole("heading", { name: "sales.items" })).toHaveCount(0);
    await expect(page.getByText("Klik kotak untuk melihat detail table.")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/table=\d+/);
    await expect(page.getByRole("heading", { name: "sales.orders" })).toBeVisible();

    await page.getByRole("button", { name: "< Kembali" }).click();
    await expect(page).not.toHaveURL(/table=\d+/);
    await page.getByRole("button", { name: /^sales\.orders / }).click();
    await expect(page.getByRole("heading", { name: "sales.orders" })).toBeVisible();
    await page.getByRole("button", { name: "Daftar" }).click();
    await expect(page).toHaveURL(/view=list/);
    await expect(page).toHaveURL(/table=\d+/);
    await page.getByRole("button", { name: "< Kembali" }).click();
    await expect(page).toHaveURL(/view=list/);
    await expect(page).not.toHaveURL(/table=\d+/);
    await expect(page.getByText("Klik kotak untuk melihat detail table.")).toBeVisible();
    await expect(page.getByRole("link", { name: "sales.orders" })).toBeVisible();

    await page.getByRole("link", { name: "sales.items" }).click();
    await expect(page.getByRole("heading", { name: "sales.items" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/table=\d+/);
    await expect(page).toHaveURL(/view=list/);
    await expect(page.getByText("Klik kotak untuk melihat detail table.")).toBeVisible();
  });

  test("M3-R4 Semua schema konsisten dengan Esc dan tombol kembali browser", async ({ page }) => {
    await page.goto("/?connection=toko-produksi&view=map");
    await page.getByRole("button", { name: /^\+14 lain/ }).click();
    await expect(page).toHaveURL(/schema=sales/);
    await page.getByRole("button", { name: "Semua schema" }).click();
    await expect(page).not.toHaveURL(/schema=sales/);
    await expect(page.getByRole("button", { name: "Semua schema" })).toHaveCount(0);

    await page.getByRole("button", { name: /^\+14 lain/ }).click();
    await expect(page).toHaveURL(/schema=sales/);
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/schema=sales/);
    await expect(page.getByRole("button", { name: "Semua schema" })).toHaveCount(0);

    const before = page.url();
    await page.getByRole("button", { name: /^\+14 lain/ }).click();
    await expect(page).toHaveURL(/schema=sales/);
    await page.goBack();
    await expect(page).not.toHaveURL(/schema=sales/);
    expect(before).not.toContain("schema=sales");
  });

  test("M3-R5 fokus pindah ke panel dan kembali ke kotak atau baris asal saat ditutup", async ({ page }) => {
    await page.goto("/?connection=toko-produksi&view=map");
    const orders = page.getByRole("button", { name: /^sales\.orders / });
    await orders.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "sales.orders" })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() =>
          Boolean(document.activeElement?.closest("[data-detail-panel]")),
        ),
      )
      .toBe(true);

    const back = page.getByRole("button", { name: "< Kembali" });
    await back.focus();
    await page.keyboard.press("Enter");
    await expect(page).not.toHaveURL(/table=\d+/);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          return el?.dataset.tableId ?? "";
        }),
      )
      .toBe("1");
    await expect(orders).toBeFocused();

    await page.getByRole("button", { name: "Daftar" }).click();
    const link = page.getByRole("link", { name: "sales.items" });
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "sales.items" })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() =>
          Boolean(document.activeElement?.closest("[data-detail-panel]")),
        ),
      )
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/table=\d+/);
    await expect(link).toBeFocused();
  });

  test("M3-R5 dialog bantuan menerima fokus, menahan fokus di dalam, dan mengembalikannya", async ({ page }) => {
    await page.goto("/?connection=toko-produksi&view=map");
    const helpButton = page.getByRole("button", { name: "Bantuan" });
    await helpButton.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))))
      .toBe(true);
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
    await page.keyboard.press("Shift+Tab");
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(helpButton).toBeFocused();
  });

  test("M3-R6 gagal memuat koneksi menampilkan penyebab dan tombol coba lagi", async ({ page }) => {
    let fail = true;
    await page.route("**/api/connections/kecil/overview", async (route) => {
      if (fail) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ ok: false, error: { code: "UNKNOWN", message: "x" } }),
        });
      } else {
        await route.continue();
      }
    });
    await page.goto("/?connection=toko-produksi&view=map");
    await page.getByLabel("Koneksi").selectOption("kecil");
    await expect(page.getByText("Koneksi gagal karena sebab yang tidak dikenal.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Coba lagi" })).toBeVisible();
    await expect(page.getByText("Memuat…")).toHaveCount(0);
    fail = false;
    await page.getByRole("button", { name: "Coba lagi" }).click();
    await expect(page.getByText(/terpakai \(<1%\)/)).toBeVisible();
    await expect(page.getByLabel("Koneksi")).toHaveValue("kecil");
  });

  test("M3-R6 jawaban koneksi sebelumnya yang terlambat tidak menimpa koneksi sekarang", async ({ page }) => {
    await page.goto("/?connection=toko-produksi&view=map");
    await page.route("**/api/connections/kecil/overview", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    });
    await page.getByLabel("Koneksi").selectOption("kecil");
    await page.getByLabel("Koneksi").selectOption("toko-produksi");
    await expect(page.getByText("332 GB dari 500 GB terpakai (66%)")).toBeVisible();
    await page.waitForTimeout(900);
    await expect(page.getByText("332 GB dari 500 GB terpakai (66%)")).toBeVisible();
    await expect(page.getByText(/terpakai \(<1%\)/)).toHaveCount(0);
    await expect(page.getByLabel("Koneksi")).toHaveValue("toko-produksi");
  });

  test("M3-R7 data pertama yang belum ada diambil ulang sendiri tanpa memuat ulang halaman", async ({ page }) => {
    const now = Date.now();
    let polls = 0;
    await page.route("**/api/connections/baru/overview", async (route) => {
      polls += 1;
      const hasData = polls >= 2;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          data: {
            connection: { name: "baru", type: "postgres" },
            snapshot: hasData
              ? {
                  takenAt: now,
                  databaseBytes: 10_000_000_000,
                  statsResetAt: null,
                  startedAt: null,
                  warnings: [],
                }
              : null,
            latestAttempt: hasData ? { takenAt: now, ok: true, errorCode: null } : null,
            snapshotCount: hasData ? 1 : 0,
            box: hasData
              ? {
                  source: "manual",
                  tableBytes: 5_000_000_000,
                  systemBytes: 5_000_000_000,
                  outsideBytes: null,
                  emptyBytes: 490_000_000_000,
                  outerBytes: 500_000_000_000,
                  usedBytes: 10_000_000_000,
                  usedPercent: 2,
                  excessBytes: 0,
                }
              : null,
            tables: hasData
              ? [
                  {
                    id: 900,
                    schema: "sales",
                    name: "orders",
                    kind: "table",
                    partitions: 0,
                    dataBytes: 5_000_000_000,
                    indexBytes: 0,
                    bytes: 5_000_000_000,
                    rowEstimate: null,
                    readsTotal: null,
                    writesTotal: null,
                    lastReadAt: null,
                    lastWriteAt: null,
                    firstSeenAt: now,
                    observedSince: now,
                  },
                ]
              : [],
          },
        }),
      });
    });
    await page.goto("/?connection=toko-produksi&view=map");
    await page.getByLabel("Koneksi").selectOption("baru");
    await expect(page.getByText("Mengambil data pertama dari baru…")).toBeVisible();
    await expect(page.getByText("10 GB dari 500 GB terpakai (2%)")).toBeVisible();
    await expect(page.getByRole("button", { name: /^sales\.orders / })).toBeVisible();
    expect(polls).toBeGreaterThanOrEqual(2);
  });

  test("M3-R7 pengambilan ulang hanya saat tab terlihat", async ({ page }) => {
    let polls = 0;
    await page.route("**/api/connections/baru/overview", async (route) => {
      polls += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          data: {
            connection: { name: "baru", type: "postgres" },
            snapshot: null,
            latestAttempt: null,
            snapshotCount: 0,
            box: null,
            tables: [],
          },
        }),
      });
    });
    await page.goto("/?connection=toko-produksi&view=map");
    await page.getByLabel("Koneksi").selectOption("baru");
    await expect(page.getByText("Mengambil data pertama dari baru…")).toBeVisible();
    await expect.poll(() => polls, { timeout: 5000 }).toBeGreaterThanOrEqual(2);
    await page.evaluate(() => {
      let hidden = true;
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => (hidden ? "hidden" : "visible"),
      });
      (window as unknown as { __setHidden: (value: boolean) => void }).__setHidden = (value) => {
        hidden = value;
        document.dispatchEvent(new Event("visibilitychange"));
      };
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const hiddenCount = polls;
    await page.waitForTimeout(1600);
    expect(polls).toBe(hiddenCount);
    await page.evaluate(() => {
      (window as unknown as { __setHidden: (value: boolean) => void }).__setHidden(false);
    });
    await expect.poll(() => polls, { timeout: 4000 }).toBeGreaterThan(hiddenCount);
  });

  test("M3-R7 pembaruan berkala tidak mengganggu pilihan, pencarian, gulir, dan fokus", async ({ page }) => {
    await page.clock.install();
    let served = 0;
    await page.route("**/api/connections/toko-produksi/overview", async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      served += 1;
      json.data.box.usedBytes = 340_000_000_000;
      json.data.box.usedPercent = 68;
      json.data.snapshot.takenAt = Date.now();
      await route.fulfill({ response, json });
    });
    await page.setViewportSize({ width: 1000, height: 500 });
    await page.goto("/?connection=toko-produksi&view=list&sort=name-asc&q=crm");
    await expect(page.getByRole("link", { name: "crm.customers" })).toBeVisible();
    const search = page.getByRole("searchbox");
    await search.focus();
    await expect(search).toBeFocused();
    await search.fill("crm");
    await page.evaluate(() => window.scrollTo(0, 180));
    const before = await page.evaluate(() => ({
      url: window.location.href,
      scrollY: window.scrollY,
      value: (document.querySelector('input[type="search"]') as HTMLInputElement).value,
    }));
    expect(before.scrollY).toBeGreaterThan(0);
    await page.clock.fastForward(16000);
    await expect
      .poll(() => page.locator("body").innerText(), { timeout: 5000 })
      .toContain("340 GB dari 500 GB terpakai (68%)");
    expect(served).toBeGreaterThanOrEqual(1);
    const after = await page.evaluate(() => ({
      url: window.location.href,
      scrollY: window.scrollY,
      value: (document.querySelector('input[type="search"]') as HTMLInputElement).value,
      focused: document.activeElement === document.querySelector('input[type="search"]'),
    }));
    expect(after).toEqual({ ...before, focused: true });
  });

  test("M3-R8 Salin nama menyalin dan memberi umpan balik; tetap berguna bila clipboard ditolak", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/?connection=toko-produksi&view=map");
    await page.getByRole("button", { name: /^logs\.audit_2023 / }).click();
    const copyButton = page.getByRole("button", { name: "Salin nama" });
    await expect(copyButton).toBeVisible();
    await copyButton.click();
    await expect(page.getByText("Nama disalin")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("logs.audit_2023");

    const page2 = await context.newPage();
    await page2.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error("denied")) },
      });
    });
    await page2.goto("/?connection=toko-produksi&view=map");
    await page2.getByRole("button", { name: /^logs\.audit_2023 / }).click();
    await page2.getByRole("button", { name: "Salin nama" }).click();
    await expect(page2.getByText(/Clipboard tidak tersedia/)).toBeVisible();
    const manual = page2.getByRole("textbox", { name: "Salin nama" });
    await expect(manual).toHaveValue("logs.audit_2023");
    expect(await manual.getAttribute("readonly")).not.toBeNull();
    await page2.close();
  });

  test("M3-R11 padding ada di elemen dalam kotak dan ukuran semua jenis kotak sama dengan tata letak", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const seenKinds = new Set<string>();
    for (const connection of ["kecil-app", "toko-produksi"] as const) {
      await page.goto(`/?connection=${connection}&view=map`);
      const region = page.locator("[data-map-region]");
      await expect(region).toBeVisible();
      await expect
        .poll(async () =>
          page.evaluate(() => {
            const el = document.querySelector("[data-map-region]") as HTMLElement | null;
            const width = Number(el?.dataset.mapWidth ?? 0);
            return Math.abs(width - (el?.clientWidth ?? -1)) < 2;
          }),
        )
        .toBe(true);

      const geometry = await page.evaluate(() => {
        const map = document.querySelector("[data-map-region]") as HTMLElement;
        const mapRect = map.getBoundingClientRect();
        const boxes = [...map.querySelectorAll<HTMLElement>("[data-map-box]")].map((el) => {
          const rect = el.getBoundingClientRect();
          const style = el.style;
          const computed = getComputedStyle(el);
          const content = el.querySelector<HTMLElement>("[data-box-content]");
          const contentStyle = content ? getComputedStyle(content) : null;
          return {
            kind: el.dataset.mapBox,
            category: el.dataset.category ?? null,
            schema: el.dataset.schema ?? null,
            actual: {
              left: rect.left - mapRect.left,
              top: rect.top - mapRect.top,
              width: rect.width,
              height: rect.height,
            },
            expected: {
              left: (parseFloat(style.left) / 100) * mapRect.width,
              top: (parseFloat(style.top) / 100) * mapRect.height,
              width: (parseFloat(style.width) / 100) * mapRect.width,
              height: (parseFloat(style.height) / 100) * mapRect.height,
            },
            padding: [
              computed.paddingTop,
              computed.paddingRight,
              computed.paddingBottom,
              computed.paddingLeft,
            ],
            contentPadding: contentStyle
              ? [
                  contentStyle.paddingTop,
                  contentStyle.paddingRight,
                  contentStyle.paddingBottom,
                  contentStyle.paddingLeft,
                ]
              : null,
          };
        });
        const emptyCategory = map.querySelector<HTMLElement>(
          '[data-map-box="category"][data-category="empty"]',
        );
        const emptyTextRects = emptyCategory
          ? [...emptyCategory.querySelectorAll("[data-box-line]")]
              .filter((span) => Boolean(span.textContent?.trim()))
              .map((span) => span.getBoundingClientRect().toJSON() as DOMRect)
          : [];
        return { boxes, emptyTextRects };
      });

      for (const box of geometry.boxes) seenKinds.add(box.kind ?? "");
      for (const box of geometry.boxes) {
        expect(box.padding, `${connection} ${box.kind} ${box.category ?? box.schema}`).toEqual([
          "0px",
          "0px",
          "0px",
          "0px",
        ]);
        expect(
          box.contentPadding,
          `${connection} ${box.kind} ${box.category ?? box.schema}`,
        ).not.toBeNull();
        expect(parseFloat(box.contentPadding![1])).toBeGreaterThan(0);
        expect(parseFloat(box.contentPadding![3])).toBeGreaterThan(0);
        for (const key of ["left", "top", "width", "height"] as const) {
          expect(
            Math.abs(box.actual[key] - box.expected[key]),
            `${connection} ${box.kind} ${box.category ?? box.schema} ${key}`,
          ).toBeLessThan(0.2);
        }
      }
      if (connection === "kecil-app") {
        // The tiny boxes on the left edge must not grow to 8px and cover the "kosong" text.
        const tiny = geometry.boxes.filter(
          (box) => box.kind === "other" || (box.kind === "category" && box.category !== "empty"),
        );
        expect(tiny.length).toBeGreaterThan(0);
        expect(tiny.some((box) => box.actual.width < 1)).toBe(true);
        for (const box of geometry.boxes) {
          if (box.kind === "category" && box.category === "empty") continue;
          const bx = box.actual.left;
          const by = box.actual.top;
          const br = bx + box.actual.width;
          const bb = by + box.actual.height;
          for (const text of geometry.emptyTextRects) {
            const ox = Math.min(br, text.right) - Math.max(bx, text.left);
            const oy = Math.min(bb, text.bottom) - Math.max(by, text.top);
            expect(ox > 0.5 && oy > 0.5, `${box.kind} covers empty label`).toBe(false);
          }
        }
      }
    }
    expect(seenKinds.has("table")).toBe(true);
    expect(seenKinds.has("other")).toBe(true);
    expect(seenKinds.has("category")).toBe(true);
  });

  test("M3-R12 tulisan kotak sempit hanya tampil bila muat utuh tanpa elipsis", async ({ page }) => {
    for (const width of [1280, 800]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/?connection=toko-produksi&view=map");
      await expect(page.locator("[data-map-region]")).toBeVisible();
      await expect
        .poll(async () =>
          page.evaluate(() => {
            const el = document.querySelector("[data-map-region]") as HTMLElement | null;
            return Math.abs(Number(el?.dataset.mapWidth ?? 0) - (el?.clientWidth ?? -1)) < 2;
          }),
        )
        .toBe(true);

      const clipped = await page.evaluate(() => {
        const map = document.querySelector("[data-map-region]") as HTMLElement;
        const issues: string[] = [];
        for (const box of [...map.querySelectorAll<HTMLElement>("[data-map-box]")]) {
          const boxRect = box.getBoundingClientRect();
          for (const span of [...box.querySelectorAll<HTMLElement>("[data-box-line]")]) {
            const text = span.textContent?.trim() ?? "";
            if (!text) continue;
            const style = getComputedStyle(span);
            if (style.textOverflow === "ellipsis") issues.push(`ellipsis:${text}`);
            if (span.scrollWidth > span.clientWidth + 1) issues.push(`overflow:${text}`);
            const rect = span.getBoundingClientRect();
            if (rect.left < boxRect.left - 1 || rect.right > boxRect.right + 1) {
              issues.push(`outside:${text}`);
            }
          }
        }
        return issues;
      });
      expect(clipped, `lebar ${width}`).toEqual([]);

      const crm = await page.evaluate(() => {
        const box = document.querySelector<HTMLElement>(
          '[data-map-box="other"][data-schema="crm"]',
        );
        if (!box) return null;
        const count = Number(box.dataset.otherCount);
        const rect = box.getBoundingClientRect();
        const content = box.querySelector<HTMLElement>("[data-box-content]");
        const contentRect = content?.getBoundingClientRect() ?? rect;
        const visible = [...box.querySelectorAll<HTMLElement>("[data-box-line]")]
          .map((span) => ({
            text: span.textContent?.trim() ?? "",
            rect: span.getBoundingClientRect().toJSON() as DOMRect,
          }))
          .filter((item) => item.text.length > 0);
        return {
          count,
          expected: `+${count} lain`,
          visible,
          ariaLabel: box.getAttribute("aria-label") ?? "",
          title: box.getAttribute("title") ?? "",
          contentWidth: contentRect.width,
        };
      });
      expect(crm, `lebar ${width} crm +N lain`).not.toBeNull();
      expect(crm!.ariaLabel).toContain(crm!.expected);
      expect(crm!.title).toContain(crm!.expected);
      if (crm!.visible.length > 0) {
        expect(crm!.visible[0].text, `lebar ${width}`).toBe(crm!.expected);
        const measured = await page.evaluate(
          ({ text, fontSize, fontWeight }) => {
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d")!;
            const family = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
            ctx.font = `${fontWeight} ${fontSize}px ${family}`;
            return ctx.measureText(text).width;
          },
          { text: crm!.expected, fontSize: 12, fontWeight: 500 },
        );
        const span = crm!.visible[0].rect;
        expect(span.width).toBeGreaterThan(0);
        expect(measured).toBeLessThanOrEqual(crm!.contentWidth + 0.5);
      } else {
        expect(crm!.visible).toEqual([]);
      }
    }
  });

  test("M3-R13 Semua schema dan Esc tidak meninggalkan riwayat ganda", async ({ page }) => {
    await page.goto("/?connection=toko-produksi&view=list");
    await expect(page.getByRole("link", { name: "sales.orders" })).toBeVisible();

    for (const close of ["Semua schema", "Escape"] as const) {
      if (close === "Escape") {
        await page.goto("/?connection=toko-produksi&view=list");
        await expect(page.getByRole("link", { name: "sales.orders" })).toBeVisible();
      }
      await page.getByRole("button", { name: "Peta" }).click();
      await expect(page).toHaveURL(/view=map/);
      await page.getByRole("button", { name: /^\+14 lain/ }).click();
      await expect(page).toHaveURL(/schema=sales/);
      if (close === "Semua schema") {
        await page.getByRole("button", { name: "Semua schema" }).click();
      } else {
        await page.keyboard.press("Escape");
      }
      await expect(page).not.toHaveURL(/schema=/);
      await page.goBack();
      await expect(page).toHaveURL(/view=list/);
      await expect(page.getByRole("link", { name: "sales.orders" })).toBeVisible();
    }
  });

  test("M3-R13 INTERNAL dibedakan dari kegagalan database", async ({ page }) => {
    await page.route("**/api/connections/kecil/overview", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          ok: false,
          error: { code: "INTERNAL", message: "Terjadi kesalahan di aplikasi." },
        }),
      });
    });
    await page.goto("/?connection=toko-produksi&view=map");
    await page.getByLabel("Koneksi").selectOption("kecil");
    await expect(page.getByText("Terjadi kesalahan di aplikasi.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Coba lagi" })).toBeVisible();
    const main = await page.locator("main").innerText();
    expect(main).not.toMatch(/Koneksi gagal/);
    expect(main).not.toMatch(/Periksa konfigurasi koneksi/);
  });

  test("M3-R9 bahasa mengganti atribut lang, kepala kolom TABLE, dan halaman config error", async ({ page }) => {
    await page.goto("/?connection=toko-produksi&view=list");
    await expect(page.locator("thead th").first()).toHaveText(/TABLE/);
    await expect(page.getByText("TABEL", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.lang)).toBe("id");
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("en");
    await expect(page.locator("thead th").first()).toHaveText(/TABLE/);
    await page.getByRole("button", { name: "ID", exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("id");

    await page.goto(`http://127.0.0.1:${Number(process.env.HOUSEKEEPERS_E2E_PORT ?? 3200) + 1}/`);
    await expect(page.getByRole("heading", { name: "Konfigurasi salah" })).toBeVisible();
    await expect(page.getByText(/harus id atau en/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe("id");
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Configuration is invalid" })).toBeVisible();
    await expect(page.getByText(/must be id or en/)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("en");
  });

});
