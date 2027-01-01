import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Home from "./page";

describe("halaman awal", () => {
  it("M0-L1 menampilkan nama produk dalam dua bahasa", () => {
    const html = renderToStaticMarkup(<Home />);
    expect(html).toContain("housekeepers");
    expect(html).toContain("Lihat apa yang memenuhi database Anda");
    expect(html).toContain("See what fills your database");
  });
});
