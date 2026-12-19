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
