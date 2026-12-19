import { lookup } from "node:dns/promises";
import { isPrivateIpAddress, safePublicHttpUrl } from "@/lib/url";

export async function resolveAndAssertPublicUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  const checked = safePublicHttpUrl(rawUrl);
  if (!checked) return { ok: false, reason: "Blocked internal or non-public URL" };
  const parsed = new URL(checked);
  try {
    const records = await lookup(parsed.hostname, { all: true });
    if (records.length === 0) return { ok: false, reason: "Hostname did not resolve" };
    for (const r of records) {
      if (isPrivateIpAddress(r.address)) {
        return { ok: false, reason: "Resolved to a private or reserved IP address" };
      }
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, reason: "Could not resolve hostname safely" };
  }
}

/** Performs an HTTP fetch while validating initial targets and every redirect hop against SSRF rules. */
export async function safeExternalFetch(rawUrl: string, init: RequestInit = {}, maxRedirects = 3): Promise<Response> {
  let current = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const target = await resolveAndAssertPublicUrl(current);
    if (!target.ok) {
      throw new Error(target.reason);
    }
    const res = await fetch(target.url.toString(), { ...init, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      await res.body?.cancel().catch(() => undefined);
      if (!loc) return res;
      try {
        current = new URL(loc, target.url).toString();
      } catch {
        throw new Error("Blocked malformed redirect URL");
      }
      continue;
    }
    return res;
  }
  throw new Error("Too many redirects");
}
