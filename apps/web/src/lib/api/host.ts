export const DEFAULT_ALLOWED_HOSTS = ["localhost", "127.0.0.1", "[::1]"] as const;

/**
 * Extract the lowercase hostname from a Host header value, dropping the port.
 * Returns null for malformed values instead of guessing.
 */
export function hostnameOf(hostHeader: string | null | undefined): string | null {
  if (!hostHeader) return null;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return null;

  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end === -1) return null;
    const rest = trimmed.slice(end + 1);
    if (rest && !/^:\d+$/.test(rest)) return null;
    return trimmed.slice(0, end + 1);
  }

  const colon = trimmed.lastIndexOf(":");
  if (colon !== -1) {
    const port = trimmed.slice(colon + 1);
    if (!/^\d+$/.test(port)) return null;
    return trimmed.slice(0, colon) || null;
  }

  return trimmed;
}

export function isHostAllowed(
  hostHeader: string | null | undefined,
  extraAllowed: readonly string[] = [],
): boolean {
  const hostname = hostnameOf(hostHeader);
  if (!hostname) return false;

  const allowed = new Set<string>(DEFAULT_ALLOWED_HOSTS);
  for (const entry of extraAllowed) {
    const normalized = hostnameOf(entry) ?? entry.trim().toLowerCase();
    if (normalized) allowed.add(normalized);
  }
  return allowed.has(hostname);
}
