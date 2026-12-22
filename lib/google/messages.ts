export interface SourceMessage {
  id: string;
  source: "gmail" | "chat";
  from: string;
  sentByUser: boolean;
  where: string; // email subject or Chat space name
  sentAt: string;
  text: string;
  url: string;
}

export interface FetchResult {
  messages: SourceMessage[];
  /** True when a limit was hit, so some messages were left out. */
  incomplete: boolean;
}

export const MAX_EMAILS = 100;
export const MAX_SPACES = 30;
export const MAX_MESSAGES_PER_SPACE = 100;
const MAX_TEXT_LENGTH = 4000;
const CONCURRENCY = 8;

async function googleGet(url: string, accessToken: string) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Google API returned ${response.status}: ${detail}`);
  }
  return response.json();
}

async function mapLimit<T, R>(items: T[], fn: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_TEXT_LENGTH
    ? `${trimmed.slice(0, MAX_TEXT_LENGTH)} [message shortened]`
    : trimmed;
}

interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: GmailPart[];
}

function findBody(part: GmailPart, mimeType: string): string | undefined {
  if (part.mimeType === mimeType && !part.filename && part.body?.data) {
    return Buffer.from(part.body.data, "base64url").toString("utf8");
  }
  for (const child of part.parts ?? []) {
    const found = findBody(child, mimeType);
    if (found) return found;
  }
}

export function emailText(payload: GmailPart): string {
  const plain = findBody(payload, "text/plain");
  if (plain?.trim()) return plain;
  return (findBody(payload, "text/html") ?? "")
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ");
}

export async function fetchGmail(
  accessToken: string,
  email: string,
  since: Date
): Promise<FetchResult> {
  const base = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
  const params = new URLSearchParams({
    q: `after:${Math.floor(since.getTime() / 1000)} -category:promotions -category:social -in:drafts -in:chats`,
    maxResults: String(MAX_EMAILS),
  });
  const list = await googleGet(`${base}?${params}`, accessToken);

  const messages = await mapLimit(
    (list.messages ?? []) as { id: string }[],
    async ({ id }): Promise<SourceMessage> => {
      const message = await googleGet(`${base}/${id}?format=full`, accessToken);
      const header = (name: string) =>
        (message.payload as GmailPart).headers?.find(
          (h) => h.name.toLowerCase() === name
        )?.value ?? "";
      return {
        id: `gmail:${id}`,
        source: "gmail",
        from: header("from"),
        sentByUser: (message.labelIds ?? []).includes("SENT"),
        where: header("subject") || "(no subject)",
        sentAt: new Date(Number(message.internalDate)).toISOString(),
        text: clip(emailText(message.payload) || message.snippet || ""),
        url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${message.threadId}`,
      };
    }
  );
  return { messages, incomplete: Boolean(list.nextPageToken) };
}

interface ChatSpace {
  name: string;
  displayName?: string;
  spaceType?: string;
  spaceUri?: string;
  lastActiveTime?: string;
}

export async function fetchChat(
  accessToken: string,
  googleUserId: string,
  since: Date
): Promise<FetchResult> {
  const base = "https://chat.googleapis.com/v1";
  const spaces: ChatSpace[] = [];
  let pageToken = "";
  do {
    const params = new URLSearchParams({ pageSize: "1000" });
    if (pageToken) params.set("pageToken", pageToken);
    const page = await googleGet(`${base}/spaces?${params}`, accessToken);
    spaces.push(...(page.spaces ?? []));
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);

  // Spaces with no reported activity time are kept, in case they are active.
  const activeAt = (space: ChatSpace) =>
    space.lastActiveTime ? Date.parse(space.lastActiveTime) : since.getTime();
  const active = spaces
    .filter((space) => activeAt(space) >= since.getTime())
    .sort((a, b) => activeAt(b) - activeAt(a));

  const results = await mapLimit(
    active.slice(0, MAX_SPACES),
    async (space): Promise<FetchResult> => {
      const params = new URLSearchParams({
        filter: `create_time > "${since.toISOString()}"`,
        orderBy: "DESC",
        pageSize: String(MAX_MESSAGES_PER_SPACE),
      });
      const page = await googleGet(
        `${base}/${space.name}/messages?${params}`,
        accessToken
      );
      const where =
        space.displayName ||
        (space.spaceType === "DIRECT_MESSAGE" ? "Direct message" : "Group chat");
      return {
        messages: (page.messages ?? [])
          .filter((message: { text?: string }) => message.text?.trim())
          .map(
            (message: any): SourceMessage => ({
              id: `chat:${message.name}`,
              source: "chat",
              from:
                message.sender?.displayName ||
                message.sender?.email ||
                message.sender?.name ||
                "Unknown",
              sentByUser: message.sender?.name === `users/${googleUserId}`,
              where,
              sentAt: message.createTime,
              text: clip(message.text),
              url: space.spaceUri || "https://chat.google.com/",
            })
          ),
        incomplete: Boolean(page.nextPageToken),
      };
    }
  );
  return {
    messages: results.flatMap((result) => result.messages),
    incomplete:
      active.length > MAX_SPACES || results.some((result) => result.incomplete),
  };
}
