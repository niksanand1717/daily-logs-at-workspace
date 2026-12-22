import { type NextRequest, NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api-error";
import { requireUserId } from "@/lib/auth";
import {
  fetchChat,
  fetchGmail,
  type FetchResult,
} from "@/lib/google/messages";
import { CHAT_SCOPES, getGoogleAccess, GMAIL_SCOPE } from "@/lib/google/oauth";
import { extractInsights } from "@/lib/insights";
import type { InsightsResponse } from "@/types/insights";

export const maxDuration = 120;

const MAX_RANGE_MS = 8 * 24 * 60 * 60 * 1000;

function parseBody(body: any): { since: Date; timeZone: string } {
  const since = new Date(body?.since);
  const age = Date.now() - since.getTime();
  if (!(age >= 0 && age <= MAX_RANGE_MS)) {
    throw new ApiError(400, "Choose a start time within the last week");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: body.timeZone });
  } catch {
    throw new ApiError(400, "Unknown time zone");
  }
  return { since, timeZone: body.timeZone ?? "UTC" };
}

export async function POST(request: NextRequest) {
  try {
    const userId = await requireUserId(request);
    const { since, timeZone } = parseBody(
      await request.json().catch(() => null)
    );
    const { accessToken, connection } = await getGoogleAccess(userId);

    const sources: {
      name: string;
      allowed: boolean;
      load: () => Promise<FetchResult>;
    }[] = [
      {
        name: "Gmail",
        allowed: connection.scopes.includes(GMAIL_SCOPE),
        load: () => fetchGmail(accessToken, connection.email, since),
      },
      {
        name: "Google Chat",
        allowed: CHAT_SCOPES.every((s) => connection.scopes.includes(s)),
        load: () => fetchChat(accessToken, connection.googleUserId, since),
      },
    ];

    const warnings: string[] = [];
    let loaded = 0;
    // One source failing should not hide the other, but it must be reported.
    const messages = (
      await Promise.all(
        sources.map(async ({ name, allowed, load }) => {
          if (!allowed) {
            warnings.push(`${name} access was not granted, so it was skipped.`);
            return [];
          }
          try {
            const result = await load();
            loaded++;
            if (result.incomplete) {
              warnings.push(
                `${name} had too many messages, so only the most recent were read.`
              );
            }
            return result.messages;
          } catch (error) {
            console.error(`Error reading ${name}:`, error);
            warnings.push(`${name} could not be read.`);
            return [];
          }
        })
      )
    ).flat();
    if (loaded === 0) throw new ApiError(502, warnings.join(" "));

    const body: InsightsResponse = {
      insights: await extractInsights(messages, timeZone),
      messageCount: messages.length,
      warnings,
    };
    return NextResponse.json(body);
  } catch (error) {
    return errorResponse(error, "Failed to create the summary");
  }
}
