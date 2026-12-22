"use client";

import { useCallback } from "react";
import { useAuth0 } from "@auth0/auth0-react";

/** Calls this app's API as the signed-in user; throws the server's message on failure. */
export function useApi() {
  const { getIdTokenClaims, getAccessTokenSilently } = useAuth0();

  return useCallback(
    async <T>(path: string, init?: RequestInit): Promise<T> => {
      let claims = await getIdTokenClaims();
      if (!claims?.exp || claims.exp * 1000 < Date.now() + 60_000) {
        await getAccessTokenSilently({ cacheMode: "off" });
        claims = await getIdTokenClaims();
      }
      if (!claims) throw new Error("Please sign in again");

      const response = await fetch(path, {
        ...init,
        headers: {
          ...(init?.body ? { "Content-Type": "application/json" } : {}),
          Authorization: `Bearer ${claims.__raw}`,
        },
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(body?.error ?? `Request failed (${response.status})`);
      }
      return body as T;
    },
    [getIdTokenClaims, getAccessTokenSilently]
  );
}
