import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { NextRequest } from "next/server";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";

const db = vi.hoisted(() => ({
  notes: [] as any[],
  connections: new Map<string, any>(),
}));

vi.mock("@/lib/mongodb", () => {
  const notes = {
    find: (query: any) => ({
      sort: () => ({
        toArray: async () =>
          db.notes.filter(
            (n) => n.userId === query.userId && n.date === query.date
          ),
      }),
    }),
    insertOne: async (note: any) => {
      db.notes.push({ ...note, _id: db.notes.length });
      return { insertedId: db.notes.length - 1 };
    },
    findOne: async ({ _id }: any) => db.notes[_id],
    aggregate: (stages: any[]) => ({ toArray: async () => stages }),
  };
  const connections = {
    findOne: async ({ _id }: any) => db.connections.get(_id) ?? null,
    updateOne: async ({ _id }: any, { $set }: any) => {
      db.connections.set(_id, { _id, ...$set });
    },
    deleteOne: async ({ _id }: any) => db.connections.delete(_id),
    findOneAndDelete: async ({ _id }: any) => {
      const found = db.connections.get(_id) ?? null;
      db.connections.delete(_id);
      return found;
    },
  };
  return {
    default: Promise.resolve({
      db: () => ({
        collection: (name: string) => (name === "notes" ? notes : connections),
      }),
    }),
  };
});

import { GET as callback } from "@/app/api/google/callback/route";
import { POST as connect } from "@/app/api/google/connect/route";
import { POST as disconnect } from "@/app/api/google/disconnect/route";
import { GET as status } from "@/app/api/google/status/route";
import { POST as insights } from "@/app/api/insights/route";
import { GET as previous } from "@/app/api/notes/previous/route";
import { GET as getNotes, POST as postNote } from "@/app/api/notes/route";

const ORIGIN = "https://app.test";
const SCOPES =
  "openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/chat.spaces.readonly https://www.googleapis.com/auth/chat.messages.readonly";

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let otherKeys: typeof keys;
let jwk: any;
let google: {
  scope: string;
  refresh: () => Response;
  chat: (url: URL) => Response;
};
let claude: { request?: any; stop: string; insights: any[] };

const json = (body: unknown, code = 200) => Response.json(body, { status: code });
const b64 = (text: string) => Buffer.from(text).toString("base64url");

function token(
  sub: string,
  { issuer = "https://auth.test/", audience = "client", expires = "1h", key = keys } = {}
) {
  return new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setSubject(sub)
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(key.privateKey);
}

async function request(path: string, user?: string, body?: unknown, jwt?: string) {
  const bearer = jwt ?? (user && (await token(user)));
  return new NextRequest(ORIGIN + path, {
    method: body === undefined ? "GET" : "POST",
    headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function connectGoogle(user: string) {
  const started = await connect(await request("/api/google/connect", user, {}));
  const state = new URL((await started.json()).url).searchParams.get("state")!;
  const cookie = started.cookies.get("google_oauth_state")!.value;
  return { state, cookie };
}

function returnFromGoogle(state: string, cookie?: string) {
  return callback(
    new NextRequest(`${ORIGIN}/api/google/callback?code=abc&state=${state}`, {
      headers: cookie ? { Cookie: `google_oauth_state=${cookie}` } : {},
    })
  );
}

const summaryBody = () => ({
  since: new Date(Date.now() - 3_600_000).toISOString(),
  timeZone: "Asia/Kolkata",
});

beforeAll(async () => {
  keys = await generateKeyPair("RS256");
  otherKeys = await generateKeyPair("RS256");
  jwk = { ...(await exportJWK(keys.publicKey)), kid: "k1", alg: "RS256" };
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(process.env, {
    NEXT_PUBLIC_AUTH0_DOMAIN: "auth.test",
    NEXT_PUBLIC_AUTH0_CLIENT_ID: "client",
    GOOGLE_CLIENT_ID: "gid",
    GOOGLE_CLIENT_SECRET: "gsecret",
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    ANTHROPIC_API_KEY: "test",
  });

  vi.stubGlobal("fetch", async (input: any, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host === "auth.test") return json({ keys: [jwk] });
    if (url.href === "https://oauth2.googleapis.com/revoke") return json({});
    if (url.href === "https://oauth2.googleapis.com/token") {
      const params = init!.body as URLSearchParams;
      if (params.get("grant_type") === "refresh_token") {
        expect(params.get("refresh_token")).toBe("refresh-secret");
        return google.refresh();
      }
      return json({
        refresh_token: "refresh-secret",
        scope: google.scope,
        id_token: `${b64('{"alg":"none"}')}.${b64('{"sub":"42","email":"me@work.test"}')}.x`,
      });
    }
    if (url.host === "gmail.googleapis.com") {
      if (url.pathname.endsWith("/messages")) return json({ messages: [{ id: "m1" }] });
      return json({
        threadId: "t1",
        labelIds: ["INBOX"],
        internalDate: String(Date.now()),
        payload: {
          mimeType: "multipart/alternative",
          headers: [
            { name: "From", value: "Asha <asha@work.test>" },
            { name: "Subject", value: "Launch" },
          ],
          parts: [
            { mimeType: "text/html", body: { data: b64("<p>html</p>") } },
            { mimeType: "text/plain", body: { data: b64("Great work on the launch ✓") } },
          ],
        },
      });
    }
    if (url.host === "chat.googleapis.com") return google.chat(url);
    if (url.host === "api.anthropic.com") {
      claude.request = JSON.parse(String(init!.body));
      return json({
        id: "msg",
        type: "message",
        role: "assistant",
        model: "test",
        stop_reason: claude.stop,
        content: [{ type: "text", text: JSON.stringify({ insights: claude.insights }) }],
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    }
    throw new Error(`Unexpected request to ${url}`);
  });
});

beforeEach(() => {
  db.notes.length = 0;
  db.connections.clear();
  google = {
    scope: SCOPES,
    refresh: () => json({ access_token: "access" }),
    chat: (url) =>
      url.pathname === "/v1/spaces"
        ? json({
            spaces: [
              { name: "spaces/A", displayName: "Team", spaceUri: "https://chat.google.com/room/A", lastActiveTime: new Date().toISOString() },
              { name: "spaces/OLD", displayName: "Old", lastActiveTime: "2020-01-01T00:00:00Z" },
            ],
          })
        : json({
            messages: [
              { name: `${url.pathname.split("/v1/")[1]}/1`, text: "Report is due Friday", createTime: new Date().toISOString(), sender: { name: "users/42" } },
            ],
          }),
  };
  claude = { stop: "end_turn", insights: [] };
});

test("every private route rejects missing, forged, expired and foreign tokens", async () => {
  const bad = [
    undefined,
    await token("alice", { key: otherKeys }),
    await token("alice", { expires: "-1h" }),
    await token("alice", { audience: "another-app" }),
    await token("alice", { issuer: "https://evil.test/" }),
  ];
  for (const jwt of bad) {
    const responses = [
      await getNotes(await request("/api/notes?date=2026-01-01&userId=alice", undefined, undefined, jwt)),
      await previous(await request("/api/notes/previous?userId=alice", undefined, undefined, jwt)),
      await status(await request("/api/google/status", undefined, undefined, jwt)),
      await postNote(await request("/api/notes", undefined, { userId: "alice" }, jwt)),
      await connect(await request("/api/google/connect", undefined, {}, jwt)),
      await disconnect(await request("/api/google/disconnect", undefined, {}, jwt)),
      await insights(await request("/api/insights", undefined, summaryBody(), jwt)),
    ];
    expect(responses.map((r) => r.status)).toEqual(Array(7).fill(401));
  }
});

test("notes belong to the signed-in user, whatever userId is sent", async () => {
  await postNote(
    await request("/api/notes", "alice", { content: "mine", date: "2026-01-01", userId: "bob" })
  );
  expect(db.notes[0].userId).toBe("alice");

  const read = async (user: string) =>
    (await getNotes(await request("/api/notes?date=2026-01-01&userId=alice", user))).json();
  expect(await read("alice")).toHaveLength(1);
  expect(await read("bob")).toHaveLength(0);

  const stages = await (await previous(await request("/api/notes/previous?userId=alice", "bob"))).json();
  expect(stages[0].$match.userId).toBe("bob");
});

test("connects Google and stores the refresh token encrypted", async () => {
  const { state, cookie } = await connectGoogle("alice");
  const response = await returnFromGoogle(state, cookie);
  expect(response.headers.get("location")).toBe(`${ORIGIN}/dashboard?google=connected`);
  expect(JSON.stringify([...db.connections.values()])).not.toContain("refresh-secret");
  expect(await (await status(await request("/api/google/status", "alice"))).json()).toEqual({
    connected: true,
    email: "me@work.test",
    gmail: true,
    chat: true,
  });
});

test("rejects a callback with a missing cookie or the wrong state", async () => {
  const { state, cookie } = await connectGoogle("alice");
  for (const response of [
    await returnFromGoogle(state),
    await returnFromGoogle("wrong", cookie),
    await returnFromGoogle(state, "tampered"),
  ]) {
    expect(response.headers.get("location")).toContain("google=error");
  }
  expect(db.connections.size).toBe(0);
});

test("summarizes Gmail and Chat, dropping items for unknown messages", async () => {
  const { state, cookie } = await connectGoogle("alice");
  await returnFromGoogle(state, cookie);
  claude.insights = [
    { messageId: "gmail:m1", category: "appreciation", summary: "Asha praised the launch.", dueDate: "2026-01-02" },
    { messageId: "chat:spaces/A/messages/1", category: "deadline", summary: "Report due.", dueDate: "2026-12-25" },
    { messageId: "made-up", category: "update", summary: "Invented.", dueDate: null },
  ];
  const response = await insights(await request("/api/insights", "alice", summaryBody()));
  const body = await response.json();

  expect(response.status).toBe(200);
  expect(body.messageCount).toBe(2);
  expect(body.warnings).toEqual([]);
  expect(body.insights).toMatchObject([
    { category: "appreciation", dueDate: null, where: "Launch", url: "https://mail.google.com/mail/?authuser=me%40work.test#all/t1" },
    { category: "deadline", dueDate: "2026-12-25", where: "Team", url: "https://chat.google.com/room/A" },
  ]);

  const sent = JSON.parse(claude.request.messages[0].content);
  expect(sent.timeZone).toBe("Asia/Kolkata");
  expect(sent.messages[0]).toMatchObject({ text: "Great work on the launch ✓", sentByUser: false });
  expect(sent.messages[1]).toMatchObject({ sentByUser: true });
  expect(claude.request.output_config.format.type).toBe("json_schema");
});

test("still summarizes Gmail, with a warning, when Chat fails or is not granted", async () => {
  google.chat = () => json({ error: "Chat app not configured" }, 404);
  let flow = await connectGoogle("alice");
  await returnFromGoogle(flow.state, flow.cookie);
  let body = await (await insights(await request("/api/insights", "alice", summaryBody()))).json();
  expect(body).toMatchObject({ messageCount: 1, warnings: ["Google Chat could not be read."] });

  google.scope = "openid email https://www.googleapis.com/auth/gmail.readonly";
  flow = await connectGoogle("alice");
  await returnFromGoogle(flow.state, flow.cookie);
  body = await (await insights(await request("/api/insights", "alice", summaryBody()))).json();
  expect(body.warnings).toEqual(["Google Chat access was not granted, so it was skipped."]);
});

test("reports unusable Claude output instead of showing an empty summary", async () => {
  const { state, cookie } = await connectGoogle("alice");
  await returnFromGoogle(state, cookie);
  claude.stop = "refusal";
  const response = await insights(await request("/api/insights", "alice", summaryBody()));
  expect(response.status).toBe(502);
});

test("asks to reconnect when Google access was revoked", async () => {
  const { state, cookie } = await connectGoogle("alice");
  await returnFromGoogle(state, cookie);
  google.refresh = () => json({ error: "invalid_grant" }, 400);
  const response = await insights(await request("/api/insights", "alice", summaryBody()));
  expect(response.status).toBe(409);
  expect(db.connections.size).toBe(0);
});

test("rejects bad date ranges and time zones", async () => {
  const month = new Date(Date.now() - 30 * 86_400_000).toISOString();
  for (const body of [{}, { ...summaryBody(), since: month }, { ...summaryBody(), timeZone: "Nope/Nope" }]) {
    expect((await insights(await request("/api/insights", "alice", body))).status).toBe(400);
  }
});

test("disconnect removes the stored connection", async () => {
  const { state, cookie } = await connectGoogle("alice");
  await returnFromGoogle(state, cookie);
  const response = await disconnect(await request("/api/google/disconnect", "alice", {}));
  expect(await response.json()).toEqual({ revoked: true });
  expect(db.connections.size).toBe(0);
});
