import { randomBytes } from "crypto";
import { type NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-error";
import { requireUserId } from "@/lib/auth";
import { encrypt } from "@/lib/encryption";
import { authorizationUrl, redirectUri, STATE_COOKIE } from "@/lib/google/oauth";

export async function POST(request: NextRequest) {
  try {
    const userId = await requireUserId(request);
    const state = randomBytes(32).toString("base64url");
    const maxAge = 10 * 60;

    const response = NextResponse.json({
      url: authorizationUrl(redirectUri(request), state),
    });
    // Google's redirect carries no Auth0 token, so this cookie identifies the
    // user and proves the flow started in this browser.
    response.cookies.set(
      STATE_COOKIE,
      encrypt(
        JSON.stringify({ userId, state, expires: Date.now() + maxAge * 1000 }),
        STATE_COOKIE
      ),
      {
        httpOnly: true,
        secure: request.nextUrl.protocol === "https:",
        sameSite: "lax",
        path: "/api/google/callback",
        maxAge,
      }
    );
    return response;
  } catch (error) {
    return errorResponse(error, "Failed to start the Google connection");
  }
}
