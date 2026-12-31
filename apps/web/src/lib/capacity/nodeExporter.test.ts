import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { parseNodeExporterMetrics, readNodeExporter } from "./nodeExporter";

const servers: Server[] = [];

async function serve(body: string, delayMs = 0): Promise<string> {
  const server = createServer((_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(body);
    }, delayMs);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}/metrics`;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        }),
    ),
  );
});

const metrics = (samples: Array<[string, string, number]>) => {
  const lines: string[] = [];
  for (const [device, mountpoint, bytes] of samples) {
    lines.push(
      `node_filesystem_size_bytes{device="${device}",fstype="ext4",mountpoint="${mountpoint}"} ${bytes}`,
    );
    lines.push(
      `node_filesystem_avail_bytes{device="${device}",fstype="ext4",mountpoint="${mountpoint}"} ${Math.floor(bytes / 2)}`,
    );
  }
  return lines.join("\n") + "\n";
};

describe("pembaca node_exporter", () => {
  it("M1-L4 memasangkan ukuran dan avail per filesystem", () => {
    const parsed = parseNodeExporterMetrics(metrics([["/dev/sda1", "/", 1000]]));
    expect(parsed).toEqual([
      {
        device: "/dev/sda1",
        fstype: "ext4",
        mountpoint: "/",
        sizeBytes: 1000,
        availBytes: 500,
      },
    ]);
  });

  it("M1-L4 mengabaikan tmpfs, overlay, squashfs, ramfs, devtmpfs dan mount terlarang", async () => {
    const ignored = [
      ["tmpfs", "/tmp", 1, "tmpfs"],
      ["overlay", "/var/lib/docker/overlay2/x", 1, "overlay"],
      ["squashfs", "/snap/core", 1, "squashfs"],
      ["ramfs", "/dev", 1, "ramfs"],
      ["devtmpfs", "/dev", 1, "devtmpfs"],
      ["/dev/sda1", "/boot", 1, "ext4"],
      ["/dev/sda1", "/run", 1, "ext4"],
      ["/dev/sda1", "/var/lib/docker", 1, "ext4"],
    ];
    const lines: string[] = [];
    for (const [device, mountpoint, bytes, fstype] of ignored) {
      lines.push(
        `node_filesystem_size_bytes{device="${device}",fstype="${fstype}",mountpoint="${mountpoint}"} ${bytes}`,
      );
      lines.push(
        `node_filesystem_avail_bytes{device="${device}",fstype="${fstype}",mountpoint="${mountpoint}"} ${bytes}`,
      );
    }
    lines.push(
      'node_filesystem_size_bytes{device="/dev/sda2",fstype="ext4",mountpoint="/data"} 2000',
    );
    lines.push(
      'node_filesystem_avail_bytes{device="/dev/sda2",fstype="ext4",mountpoint="/data"} 1200',
    );
    const url = await serve(lines.join("\n") + "\n");
    const result = await readNodeExporter(url);
    expect(result).toEqual({
      ok: true,
      mountpoint: "/data",
      sizeBytes: 2000,
      availBytes: 1200,
    });
  });

  it("M1-N5 dua disk tanpa mount menghasilkan MOUNT_AMBIGUOUS beserta daftar mount", async () => {
    const url = await serve(
      metrics([
        ["/dev/sda1", "/", 500_000],
        ["/dev/sdb1", "/data", 300_000],
      ]),
    );
    const result = await readNodeExporter(url);
    expect(result).toEqual({
      ok: false,
      code: "MOUNT_AMBIGUOUS",
      mounts: ["/", "/data"],
    });

    const chosen = await readNodeExporter(url, { mount: "/data" });
    expect(chosen).toEqual({
      ok: true,
      mountpoint: "/data",
      sizeBytes: 300_000,
      availBytes: 150_000,
    });
  });

  it("M1-N4 node_exporter mati menghasilkan error, bukan ukuran 0", async () => {
    const result = await readNodeExporter("http://127.0.0.1:1/metrics", {
      timeoutMs: 1000,
    });
    expect(result).toEqual({ ok: false, code: "UNREACHABLE", mounts: [] });
  });

  it("M1-L4 batas waktu 5 detik dan respons paling banyak 5 MB", async () => {
    const slow = await serve(metrics([["/dev/sda1", "/", 1000]]), 200);
    const timedOut = await readNodeExporter(slow, { timeoutMs: 30 });
    expect(timedOut).toEqual({ ok: false, code: "TIMEOUT", mounts: [] });

    const big = await serve("x".repeat(200));
    const tooLarge = await readNodeExporter(big, { maxBytes: 100 });
    expect(tooLarge).toEqual({ ok: false, code: "RESPONSE_TOO_LARGE", mounts: [] });
  });

  it("M1-L4 mount yang diminta tidak ada dilaporkan", async () => {
    const url = await serve(metrics([["/dev/sda1", "/", 1000]]));
    const result = await readNodeExporter(url, { mount: "/tidak-ada" });
    expect(result).toEqual({
      ok: false,
      code: "MOUNT_NOT_FOUND",
      mounts: ["/"],
    });
  });
});
