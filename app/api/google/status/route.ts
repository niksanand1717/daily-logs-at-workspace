import { type NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-error";
import { requireUserId } from "@/lib/auth";
import { getStatus } from "@/lib/google/oauth";

export async function GET(request: NextRequest) {
  try {
    return NextResponse.json(await getStatus(await requireUserId(request)));
  } catch (error) {
    return errorResponse(error, "Failed to check the Google connection");
  }
}
