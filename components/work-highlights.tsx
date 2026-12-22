"use client";

import { useEffect, useState } from "react";
import {
  CalendarClock,
  Check,
  ExternalLink,
  Heart,
  Loader2,
  Newspaper,
  Plus,
  Sparkles,
  Trophy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNotes } from "@/contexts/notes-context";
import { useApi } from "@/hooks/use-api";
import type {
  GoogleStatus,
  Insight,
  InsightCategory,
  InsightsResponse,
} from "@/types/insights";

const CATEGORIES: {
  id: InsightCategory;
  title: string;
  noteLabel: string;
  icon: typeof Trophy;
}[] = [
  { id: "deadline", title: "Deadlines", noteLabel: "Deadline", icon: CalendarClock },
  { id: "update", title: "Updates", noteLabel: "Update", icon: Newspaper },
  { id: "achievement", title: "Achievements", noteLabel: "Achievement", icon: Trophy },
  { id: "appreciation", title: "Appreciation", noteLabel: "Appreciation", icon: Heart },
];

const SOURCE_NAMES = { gmail: "Gmail", chat: "Google Chat" };

function formatDueDate(date: string) {
  return new Date(`${date}T00:00:00`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function toNote(insight: Insight, label: string) {
  const due = insight.dueDate ? ` (due ${formatDueDate(insight.dueDate)})` : "";
  return `${label}: ${insight.summary}${due}\nSource: ${SOURCE_NAMES[insight.source]}, ${insight.where}`;
}

export function WorkHighlights() {
  const api = useApi();
  const { userId, addNote } = useNotes();
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [result, setResult] = useState<InsightsResponse | null>(null);
  const [saved, setSaved] = useState<Set<Insight>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    // Show the outcome of the Google redirect once, then clean up the URL.
    const outcome = new URLSearchParams(window.location.search).get("google");
    if (!outcome) return;
    if (outcome === "cancelled") setMessage("Google was not connected.");
    if (outcome === "error") {
      setMessage("Google could not be connected. Please try again.");
    }
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const showError = (error: unknown) =>
    setMessage(error instanceof Error ? error.message : "Something went wrong");

  const loadStatus = () =>
    api<GoogleStatus>("/api/google/status").then(setStatus).catch(showError);

  useEffect(() => {
    if (userId) loadStatus();
  }, [userId]);

  const run = async (name: string, action: () => Promise<void>) => {
    setBusy(name);
    setMessage(null);
    try {
      await action();
    } catch (error) {
      showError(error);
      // The server drops a connection whose access was revoked.
      await loadStatus();
    } finally {
      setBusy(null);
    }
  };

  const connect = () =>
    run("connect", async () => {
      const { url } = await api<{ url: string }>("/api/google/connect", {
        method: "POST",
      });
      window.location.assign(url);
    });

  const disconnect = () =>
    run("disconnect", async () => {
      const { revoked } = await api<{ revoked: boolean }>(
        "/api/google/disconnect",
        { method: "POST" }
      );
      setStatus({ connected: false });
      setResult(null);
      if (!revoked) {
        setMessage(
          "Disconnected here, but Google did not confirm it. You can also remove access at myaccount.google.com/permissions."
        );
      }
    });

  const summarize = (days: number) =>
    run(`summary-${days}`, async () => {
      const since = new Date();
      since.setHours(0, 0, 0, 0);
      since.setDate(since.getDate() - (days - 1));
      setResult(
        await api<InsightsResponse>("/api/insights", {
          method: "POST",
          body: JSON.stringify({
            since: since.toISOString(),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }),
        })
      );
      setSaved(new Set());
    });

  const save = (insight: Insight, label: string) =>
    run("save", async () => {
      if (await addNote(toNote(insight, label))) {
        setSaved((previous) => new Set(previous).add(insight));
      } else {
        setMessage("The log could not be saved. Please try again.");
      }
    });

  const spinner = <Loader2 className="w-4 h-4 mr-2 animate-spin" />;

  return (
    <section className="mb-8 bg-white border border-slate-200 rounded-xl p-6 shadow-sm">
      <div className="flex items-center gap-2 mb-1">
        <Sparkles className="w-5 h-5 text-indigo-600" />
        <h2 className="text-lg font-semibold text-slate-700">Work highlights</h2>
      </div>

      {message && (
        <p role="alert" className="text-sm text-red-600 my-3">
          {message}
        </p>
      )}

      {!status && !message && (
        <p className="text-sm text-slate-500">Checking your Google account...</p>
      )}

      {status && !status.connected && (
        <>
          <p className="text-sm text-slate-500 mb-4">
            Find achievements, appreciation, deadlines and updates in your Gmail
            and Google Chat. Access is read-only. Recent messages are sent to
            Claude to create the summary, and nothing is saved until you add it
            to your log.
          </p>
          <Button
            onClick={connect}
            disabled={busy !== null}
            className="bg-indigo-600 hover:bg-indigo-700 text-white"
          >
            {busy === "connect" && spinner}
            Connect Google
          </Button>
        </>
      )}

      {status?.connected && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 text-sm text-slate-500 mb-4">
            <span className="break-all">{status.email}</span>
            <button
              onClick={disconnect}
              disabled={busy !== null}
              className="underline hover:text-slate-700 disabled:opacity-50"
            >
              Disconnect
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => summarize(1)}
              disabled={busy !== null}
              className="bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              {busy === "summary-1" && spinner}
              Summarize today
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => summarize(7)}
              disabled={busy !== null}
            >
              {busy === "summary-7" && spinner}
              Last 7 days
            </Button>
          </div>
          {busy?.startsWith("summary") && (
            <p className="text-sm text-slate-500 mt-3">
              Reading your messages. This can take up to a minute.
            </p>
          )}
        </>
      )}

      {result && (
        <div className="mt-6 space-y-6">
          {result.warnings.map((warning) => (
            <p
              key={warning}
              className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"
            >
              {warning}
            </p>
          ))}
          {result.insights.length === 0 && (
            <p className="text-sm text-slate-500">
              Nothing worth logging in {result.messageCount}{" "}
              {result.messageCount === 1 ? "message" : "messages"}.
            </p>
          )}
          {CATEGORIES.map(({ id, title, noteLabel, icon: Icon }) => {
            const items = result.insights.filter((i) => i.category === id);
            if (items.length === 0) return null;
            return (
              <div key={id}>
                <h3 className="flex items-center gap-2 font-medium text-slate-700 mb-2">
                  <Icon className="w-4 h-4 text-indigo-600" />
                  {title}
                </h3>
                <ul className="divide-y divide-slate-100">
                  {items.map((insight, index) => (
                    <li key={index} className="flex items-start gap-3 py-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-slate-700 break-words">
                          {insight.summary}
                        </p>
                        <p className="text-sm text-slate-500 break-words">
                          {insight.dueDate && (
                            <span className="font-medium text-slate-700">
                              Due {formatDueDate(insight.dueDate)}
                              {" · "}
                            </span>
                          )}
                          <a
                            href={insight.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:underline"
                          >
                            {SOURCE_NAMES[insight.source]}: {insight.where}
                            <ExternalLink className="inline w-3 h-3 ml-1" />
                          </a>
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy !== null || saved.has(insight)}
                        onClick={() => save(insight, noteLabel)}
                      >
                        {saved.has(insight) ? (
                          <>
                            <Check className="w-4 h-4 mr-1" />
                            Added
                          </>
                        ) : (
                          <>
                            <Plus className="w-4 h-4 mr-1" />
                            Add to log
                          </>
                        )}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
