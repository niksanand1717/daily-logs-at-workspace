import type { NextRequest } from "next/server";
import { decodeJwt } from "jose";
import { ApiError } from "@/lib/api-error";
import { decrypt, encrypt } from "@/lib/encryption";
import clientPromise from "@/lib/mongodb";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const CHAT_SCOPES = [
  "https://www.googleapis.com/auth/chat.spaces.readonly",
  "https://www.googleapis.com/auth/chat.messages.readonly",
];
export const STATE_COOKIE = "google_oauth_state";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

interface GoogleConnection {
  _id: string; // Auth0 user id
  email: string;
  googleUserId: string;
  scopes: string[];
  encryptedRefreshToken: string;
  connectedAt: Date;
}

async function connections() {
  const client = await clientPromise;
  return client
    .db("daily-notes")
    .collection<GoogleConnection>("google_connections");
}

function credentials() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new ApiError(500, "Google is not configured on the server");
  }
  return { client_id: clientId, client_secret: clientSecret };
}

export function redirectUri(request: NextRequest): string {
  const base = process.env.APP_BASE_URL || request.nextUrl.origin;
  return `${base.replace(/\/$/, "")}/api/google/callback`;
}

export function authorizationUrl(redirect: string, state: string): string {
  const params = new URLSearchParams({
    client_id: credentials().client_id,
    redirect_uri: redirect,
    response_type: "code",
    scope: ["openid", "email", GMAIL_SCOPE, ...CHAT_SCOPES].join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

async function requestToken(params: Record<string, string>) {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ ...credentials(), ...params }),
    signal: AbortSignal.timeout(15_000),
  });
  return { ok: response.ok, body: await response.json() };
}

export async function saveConnection(
  userId: string,
  code: string,
  redirect: string
) {
  const { ok, body } = await requestToken({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirect,
  });
  if (!ok || !body.refresh_token || !body.id_token) {
    throw new Error(`Google code exchange failed: ${body.error ?? "no token"}`);
  }

  // Received directly from Google over TLS, so the signature need not be checked.
  const identity = decodeJwt<{ email?: string }>(body.id_token);
  await (await connections()).updateOne(
    { _id: userId },
    {
      $set: {
        email: identity.email ?? "",
        googleUserId: identity.sub ?? "",
        scopes: String(body.scope ?? "").split(" "),
        encryptedRefreshToken: encrypt(body.refresh_token, userId),
        connectedAt: new Date(),
      },
    },
    { upsert: true }
  );
}

export async function getStatus(userId: string) {
  const connection = await (await connections()).findOne({ _id: userId });
  if (!connection) return { connected: false as const };
  return {
    connected: true as const,
    email: connection.email,
    gmail: connection.scopes.includes(GMAIL_SCOPE),
    chat: CHAT_SCOPES.every((scope) => connection.scopes.includes(scope)),
  };
}

export async function getGoogleAccess(userId: string) {
  const collection = await connections();
  const connection = await collection.findOne({ _id: userId });
  if (!connection) throw new ApiError(409, "Connect your Google account first");

  const { ok, body } = await requestToken({
    grant_type: "refresh_token",
    refresh_token: decrypt(connection.encryptedRefreshToken, userId),
  });
  if (!ok) {
    if (body.error === "invalid_grant") {
      // Access was revoked or expired; only a new consent can fix it.
      await collection.deleteOne({
        _id: userId,
        encryptedRefreshToken: connection.encryptedRefreshToken,
      });
      throw new ApiError(409, "Google access has expired. Please reconnect");
    }
    throw new Error(`Google token refresh failed: ${body.error}`);
  }
  return { accessToken: body.access_token as string, connection };
}

/** Returns false if Google did not confirm that the access was revoked. */
export async function disconnect(userId: string): Promise<boolean> {
  const connection = await (
    await connections()
  ).findOneAndDelete({ _id: userId });
  if (!connection) return true;
  try {
    const response = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      body: new URLSearchParams({
        token: decrypt(connection.encryptedRefreshToken, userId),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    return response.ok;
  } catch (error) {
    console.error("Error revoking Google access:", error);
    return false;
  }
}
