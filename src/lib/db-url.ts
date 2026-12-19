/**
 * Normalizes PostgreSQL connection strings so managed cloud providers
 * (Supabase pooler, Neon) negotiate TLS cleanly without disabling
 * certificate verification in application code.
 */
export function normalizeDatabaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const isManagedCloud = host.includes("supabase") || host.includes("neon.tech");
    if (isManagedCloud) {
      if (!parsed.searchParams.has("sslmode")) {
        parsed.searchParams.set("sslmode", "require");
      }
      if (parsed.searchParams.get("sslmode") === "require" && !parsed.searchParams.has("uselibpqcompat")) {
        parsed.searchParams.set("uselibpqcompat", "true");
      }
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}
