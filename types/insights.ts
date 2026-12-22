export const INSIGHT_CATEGORIES = [
  "achievement",
  "appreciation",
  "deadline",
  "update",
] as const;

export type InsightCategory = (typeof INSIGHT_CATEGORIES)[number];

export interface Insight {
  category: InsightCategory;
  summary: string;
  dueDate: string | null; // YYYY-MM-DD, deadlines only
  source: "gmail" | "chat";
  from: string;
  where: string;
  url: string;
}

export interface InsightsResponse {
  insights: Insight[];
  messageCount: number;
  warnings: string[];
}

export type GoogleStatus =
  | { connected: false }
  | { connected: true; email: string; gmail: boolean; chat: boolean };
