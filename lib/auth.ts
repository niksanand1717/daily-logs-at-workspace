import { createRemoteJWKSet, jwtVerify } from "jose";
import type { NextRequest } from "next/server";
import { ApiError } from "@/lib/api-error";

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

/**
 * Verifies the Auth0 ID token sent as a bearer token and returns the user's id.
 * API routes must use this rather than any user id supplied by the client.
 */
export async function requireUserId(request: NextRequest): Promise<string> {
  const domain = process.env.NEXT_PUBLIC_AUTH0_DOMAIN;
  const clientId = process.env.NEXT_PUBLIC_AUTH0_CLIENT_ID;
  if (!domain || !clientId) {
    throw new ApiError(500, "Auth0 is not configured on the server");
  }

  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) throw new ApiError(401, "Please sign in");

  jwks ??= createRemoteJWKSet(
    new URL(`https://${domain}/.well-known/jwks.json`)
  );

  let subject: string | undefined;
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: `https://${domain}/`,
      audience: clientId,
      algorithms: ["RS256"],
    });
    subject = payload.sub;
  } catch (error) {
    console.error("ID token rejected:", error);
  }
  if (!subject) {
    throw new ApiError(401, "Your session has expired. Please sign in again");
  }
  return subject;
}
