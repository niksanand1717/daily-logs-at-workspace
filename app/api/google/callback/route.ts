import { type NextRequest, NextResponse } from "next/server";
import { decrypt } from "@/lib/encryption";
import { redirectUri, saveConnection, STATE_COOKIE } from "@/lib/google/oauth";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const redirect = redirectUri(request);
  let result = "error";

  try {
    if (params.get("error") === "access_denied") {
      result = "cancelled";
    } else {
      const cookie = request.cookies.get(STATE_COOKIE)?.value;
      const code = params.get("code");
      if (!cookie || !code) throw new Error("Missing OAuth state or code");

      const { userId, state, expires } = JSON.parse(
        decrypt(cookie, STATE_COOKIE)
      );
      if (state !== params.get("state") || Date.now() > expires) {
        throw new Error("OAuth state is invalid or expired");
      }
      await saveConnection(userId, code, redirect);
      result = "connected";
    }
  } catch (error) {
    console.error("Error connecting Google:", error);
  }

  const response = NextResponse.redirect(
    new URL(`/dashboard?google=${result}`, redirect)
  );
  response.cookies.set(STATE_COOKIE, "", {
    path: "/api/google/callback",
    maxAge: 0,
  });
  return response;
}
