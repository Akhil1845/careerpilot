/**
 * Normalizes PostgreSQL connection strings so managed cloud providers
 * (Supabase pooler, Neon) negotiate TLS cleanly without disabling
 * certificate verification in application code.
 */
export function normalizeDatabaseUrl(raw: string, opts?: { preferTransactionPooler?: boolean }): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const isManagedCloud = host.includes("supabase") || host.includes("neon.tech");
    if (opts?.preferTransactionPooler && host.endsWith("pooler.supabase.com") && (!parsed.port || parsed.port === "5432")) {
      parsed.port = "6543";
    }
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
