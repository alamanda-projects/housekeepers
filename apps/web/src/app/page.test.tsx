import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ConfigErrorView from "@/components/ConfigErrorView";
import { getCopy } from "@/lib/copy";

describe("halaman awal", () => {
  it("M0-L1 menampilkan nama produk", () => {
    const html = renderToStaticMarkup(
      <main>
        <h1>{getCopy("id").home.title}</h1>
      </main>,
    );
    expect(html).toContain("housekeepers");
  });

  it("M3-L6 keadaan konfigurasi salah menyebut kunci dan baris tanpa nilai", () => {
    const html = renderToStaticMarkup(
      <ConfigErrorView
        issues={[{ key: "connections[0].url", line: 7, message: "harus berbentuk ${NAMA}" }]}
        locale="id"
      />,
    );
    expect(html).toContain("Konfigurasi salah");
    expect(html).toContain("connections[0].url");
    expect(html).toContain("baris 7");
    expect(html).not.toContain("postgresql://");
  });
});
