import { type NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-error";
import { requireUserId } from "@/lib/auth";
import { disconnect } from "@/lib/google/oauth";

export async function POST(request: NextRequest) {
  try {
    const revoked = await disconnect(await requireUserId(request));
    return NextResponse.json({ revoked });
  } catch (error) {
    return errorResponse(error, "Failed to disconnect Google");
  }
}
