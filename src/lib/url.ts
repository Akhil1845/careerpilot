/**
 * Strict URL and internal-path validation helpers shared across API schemas,
 * ingestion pipelines, and React components.
 */

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/** Returns normalized http(s) URL string or null for unsafe/invalid values (e.g. javascript:, data:, relative paths). */
export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed) || hasControlChars(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isSafeHttpUrl(value: unknown): boolean {
  return safeHttpUrl(value) !== null;
}

const INTERNAL_TLDS = [".local", ".localhost", ".internal", ".localdomain", ".arpa", ".home", ".lan"];

/** Checks whether an IPv4 or IPv6 literal belongs to loopback, link-local, private, CGNAT, or reserved ranges. */
export function isPrivateIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  if (!ip) return true;

  // IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith("::ffff:")) {
    const rest = ip.slice(7);
    if (rest.includes(".")) return isPrivateIpAddress(rest);
    const hexParts = rest.split(":");
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0]!, 16);
      const lo = Number.parseInt(hexParts[1]!, 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        return isPrivateIpAddress(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
      }
    }
  }

  // IPv4
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return true;
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark
    return false;
  }

  // IPv6
  if (ip === "::" || ip === "::1") return true;
  if (/^(fc|fd)[0-9a-f]{2}:/.test(ip) || /^(fc|fd)[0-9a-f]{0,2}$/.test(ip.split(":")[0] ?? "")) return true; // fc00::/7 ULA
  if (/^fe[89ab][0-9a-f]:/.test(ip)) return true; // fe80::/10 link-local
  if (/^ff[0-9a-f]{2}:/.test(ip)) return true; // multicast
  return false;
}

/** Rejects loopback/internal hostnames, bare internal labels, and private IP literals. */
export function isPublicHostname(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host || host === "localhost" || INTERNAL_TLDS.some((sfx) => host.endsWith(sfx))) return false;
  if (host.includes(":")) return !isPrivateIpAddress(host);
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return !isPrivateIpAddress(host);
  if (!host.includes(".")) return false; // Single-label internal service names like "postgres" or "metadata"
  return true;
}

/** Normalizes an http(s) URL only when it targets a public host (SSRF safeguard). */
export function safePublicHttpUrl(value: unknown): string | null {
  const safe = safeHttpUrl(value);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    if (!isPublicHostname(parsed.hostname)) return null;
    return safe;
  } catch {
    return null;
  }
}

/** Allow only same-origin relative paths for internal app navigation/redirects. */
export function safeInternalPath(next: unknown, fallback = "/dashboard"): string {
  if (typeof next !== "string") return fallback;
  const trimmed = next.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\") || hasControlChars(trimmed)) {
    return fallback;
  }
  return trimmed;
}

/** Parses bounded integers from query strings cleanly, returning fallback for empty or NaN inputs. */
export function parseBoundedInt(raw: string | null | undefined, fallback: number, min: number, max: number): number {
  if (raw === null || raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}
