import { NextResponse } from "next/server";
import {
  OAUTH_COOKIE,
  buildGoogleAuthUrl,
  canonicalOAuthStartUrl,
  createOAuthState,
  googleConfigured,
  googleRedirectUri,
  resolveAppOrigin,
} from "@/lib/oauth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("mode") === "register" ? "register" : "login";
  const next = url.searchParams.get("next");
  const origin = resolveAppOrigin(req);

  if (!googleConfigured()) {
    return NextResponse.redirect(`${origin}/${mode}?oauth_error=google_not_configured`, {
      headers: { "Cache-Control": "no-store, private" },
    });
  }

  const canonicalUrl = canonicalOAuthStartUrl(req);
  if (canonicalUrl) {
    return NextResponse.redirect(canonicalUrl, {
      headers: { "Cache-Control": "no-store, private" },
    });
  }

  const redirectUri = googleRedirectUri(req);
  const callbackUrl = new URL(redirectUri);
  const { state, codeChallenge, sealedCookie } = createOAuthState({ mode, next });
  const authUrl = buildGoogleAuthUrl({
    clientId: process.env.GOOGLE_CLIENT_ID!.trim(),
    redirectUri,
    state,
    codeChallenge,
  });

  const res = NextResponse.redirect(authUrl, {
    headers: { "Cache-Control": "no-store, private" },
  });
  res.cookies.set(OAUTH_COOKIE, sealedCookie, {
    httpOnly: true,
    sameSite: "lax",
    secure: callbackUrl.protocol === "https:",
    path: "/",
    maxAge: 600,
  });
  return res;
}
