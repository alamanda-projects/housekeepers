export type NodeExporterErrorCode =
  | "UNREACHABLE"
  | "TIMEOUT"
  | "RESPONSE_TOO_LARGE"
  | "INVALID_RESPONSE"
  | "MOUNT_AMBIGUOUS"
  | "MOUNT_NOT_FOUND"
  | "NO_FILESYSTEM";

export interface FilesystemSample {
  device: string;
  fstype: string;
  mountpoint: string;
  sizeBytes: number;
  availBytes: number;
}

export type NodeExporterResult =
  | {
      ok: true;
      mountpoint: string;
      sizeBytes: number;
      availBytes: number;
    }
  | {
      ok: false;
      code: NodeExporterErrorCode;
      mounts: string[];
    };

const IGNORED_FSTYPES = new Set([
  "tmpfs",
  "overlay",
  "squashfs",
  "ramfs",
  "devtmpfs",
]);
const IGNORED_MOUNT_PREFIXES = ["/boot", "/run", "/snap", "/var/lib/docker"];

export const NODE_EXPORTER_TIMEOUT_MS = 5_000;
export const NODE_EXPORTER_MAX_BYTES = 5_000_000;

function unescapeLabel(value: string): string {
  return value.replace(/\\(["\\n])/g, (_, ch: string) => {
    if (ch === "n") return "\n";
    return ch;
  });
}

function parseLabels(raw: string | undefined): Record<string, string> {
  const labels: Record<string, string> = {};
  if (!raw) return labels;
  const re = /([A-Za-z_][A-Za-z0-9_]*)="((?:\\.|[^"\\])*)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw))) {
    labels[match[1]] = unescapeLabel(match[2]);
  }
  return labels;
}

/** Parses Prometheus text metrics into paired filesystem size/avail samples. */
export function parseNodeExporterMetrics(text: string): FilesystemSample[] {
  const sizes = new Map<string, { device: string; fstype: string; mountpoint: string; value: number }>();
  const avails = new Map<string, number>();

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match =
      /^(node_filesystem_size_bytes|node_filesystem_avail_bytes)(?:\{([^}]*)\})?\s+(\S+)/.exec(
        line,
      );
    if (!match) continue;
    const metric = match[1];
    const labels = parseLabels(match[2]);
    const mountpoint = labels.mountpoint;
    const device = labels.device ?? "";
    const fstype = labels.fstype ?? "";
    if (!mountpoint) continue;
    const value = Number(match[3]);
    if (!Number.isFinite(value) || value < 0) continue;
    const key = `${mountpoint}\u0000${device}\u0000${fstype}`;
    if (metric === "node_filesystem_size_bytes") {
      sizes.set(key, { device, fstype, mountpoint, value });
    } else {
      avails.set(key, value);
    }
  }

  const samples: FilesystemSample[] = [];
  for (const [key, size] of sizes) {
    const avail = avails.get(key);
    if (avail === undefined) continue;
    samples.push({
      device: size.device,
      fstype: size.fstype,
      mountpoint: size.mountpoint,
      sizeBytes: size.value,
      availBytes: avail,
    });
  }
  return samples;
}

export function isIgnoredMountpoint(mountpoint: string): boolean {
  return IGNORED_MOUNT_PREFIXES.some(
    (prefix) => mountpoint === prefix || mountpoint.startsWith(`${prefix}/`),
  );
}

export interface ReadNodeExporterOptions {
  mount?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

async function readBodyLimited(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; code: "RESPONSE_TOO_LARGE" | "INVALID_RESPONSE" }> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    try {
      await response.body?.cancel();
    } catch {
      // ignore cancel errors
    }
    return { ok: false, code: "RESPONSE_TOO_LARGE" };
  }
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) return { ok: false, code: "RESPONSE_TOO_LARGE" };
    return { ok: true, text: new TextDecoder().decode(buffer) };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false, code: "RESPONSE_TOO_LARGE" };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { ok: true, text };
  } catch {
    return { ok: false, code: "INVALID_RESPONSE" };
  }
}

export async function readNodeExporter(
  url: string,
  options: ReadNodeExporterOptions = {},
): Promise<NodeExporterResult> {
  const timeoutMs = options.timeoutMs ?? NODE_EXPORTER_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? NODE_EXPORTER_MAX_BYTES;
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { accept: "text/plain" },
    });
  } catch {
    clearTimeout(timer);
    if (controller.signal.aborted) return { ok: false, code: "TIMEOUT", mounts: [] };
    return { ok: false, code: "UNREACHABLE", mounts: [] };
  }

  try {
    if (!response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      return { ok: false, code: "INVALID_RESPONSE", mounts: [] };
    }
    const body = await readBodyLimited(response, maxBytes);
    if (!body.ok) {
      if (controller.signal.aborted) return { ok: false, code: "TIMEOUT", mounts: [] };
      return { ok: false, code: body.code, mounts: [] };
    }

    const samples = parseNodeExporterMetrics(body.text).filter(
      (sample) => !IGNORED_FSTYPES.has(sample.fstype) && !isIgnoredMountpoint(sample.mountpoint),
    );
    const mounts = [...new Set(samples.map((s) => s.mountpoint))].sort();

    if (options.mount) {
      const chosen = samples.find((s) => s.mountpoint === options.mount);
      if (!chosen) return { ok: false, code: "MOUNT_NOT_FOUND", mounts };
      return {
        ok: true,
        mountpoint: chosen.mountpoint,
        sizeBytes: Math.round(chosen.sizeBytes),
        availBytes: Math.round(chosen.availBytes),
      };
    }

    if (samples.length === 0) return { ok: false, code: "NO_FILESYSTEM", mounts: [] };
    if (samples.length === 1) {
      const chosen = samples[0];
      return {
        ok: true,
        mountpoint: chosen.mountpoint,
        sizeBytes: Math.round(chosen.sizeBytes),
        availBytes: Math.round(chosen.availBytes),
      };
    }
    return { ok: false, code: "MOUNT_AMBIGUOUS", mounts };
  } finally {
    clearTimeout(timer);
  }
}
