import { type NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-error";
import { requireUserId } from "@/lib/auth";
import clientPromise from "@/lib/mongodb";
import type { Note } from "@/types/note";

export async function GET(request: NextRequest) {
  try {
    const userId = await requireUserId(request);
    const date = request.nextUrl.searchParams.get("date");

    if (!date) {
      return NextResponse.json(
        { error: "Date parameter is required" },
        { status: 400 }
      );
    }

    const client = await clientPromise;
    const db = client.db("daily-notes");
    const collection = db.collection<Note>("notes");

    const notes = await collection
      .find({ date, userId })
      .sort({ createdAt: -1 })
      .toArray();

    return NextResponse.json(notes);
  } catch (error) {
    return errorResponse(error, "Failed to fetch notes");
  }
}

export async function POST(request: NextRequest) {
  try {
    const userId = await requireUserId(request);
    const { content, date } = await request.json();

    if (!content || !date) {
      return NextResponse.json(
        { error: "Content and date are required" },
        { status: 400 }
      );
    }

    const client = await clientPromise;
    const db = client.db("daily-notes");
    const collection = db.collection<Note>("notes");

    const note: Omit<Note, "_id"> = {
      userId,
      content,
      date,
      createdAt: new Date(),
    };

    const result = await collection.insertOne(note);
    const insertedNote = await collection.findOne({ _id: result.insertedId });

    return NextResponse.json(insertedNote);
  } catch (error) {
    return errorResponse(error, "Failed to create note");
  }
}
