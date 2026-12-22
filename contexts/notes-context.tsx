"use client";

import {
  createContext,
  useContext,
  useState,
  useEffect,
  type ReactNode,
} from "react";
import type { Note, NotesContextType } from "@/types/note";
import { PreviousNotesType } from "@/components/types";
import { useApi } from "@/hooks/use-api";

const NotesContext = createContext<NotesContextType | undefined>(undefined);

export function useNotes() {
  const context = useContext(NotesContext);
  if (context === undefined) {
    throw new Error("useNotes must be used within a NotesProvider");
  }
  return context;
}

interface NotesProviderProps {
  children: ReactNode;
}

export function NotesProvider({ children }: NotesProviderProps) {
  const api = useApi();
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previousNotes, setPreviousNotes] = useState<PreviousNotesType[]>([]);
  const [userId, setUserId] = useState<string>("");

  const today = new Date().toISOString().split("T")[0];

  const fetchNotes = async (date: string) => {
    setLoading(true);
    setError(null);
    try {
      setNotes(await api<Note[]>(`/api/notes?date=${date}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  const fetchPreviousNotes = async (): Promise<PreviousNotesType[]> => {
    setLoading(true);
    setError(null);
    try {
      const prevNotes = await api<PreviousNotesType[]>("/api/notes/previous");
      setPreviousNotes(prevNotes);
      return prevNotes;
    } catch (err) {
      console.error("Error fetching previous notes:", err);
      setError(err instanceof Error ? err.message : "An error occurred");
      return [];
    } finally {
      setLoading(false);
    }
  };

  const addNote = async (content: string): Promise<boolean> => {
    setError(null);
    try {
      const newNote = await api<Note>("/api/notes", {
        method: "POST",
        body: JSON.stringify({ content, date: today }),
      });
      setNotes((prev) => [newNote, ...prev]);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
      return false;
    }
  };

  const setAuthUserId = async (newUserId: string): Promise<void> => {
    setUserId(newUserId);
  };

  useEffect(() => {
    if (userId) {
      fetchNotes(today);
      fetchPreviousNotes();
    }
  }, [today, userId]);

  return (
    <NotesContext.Provider
      value={{
        notes,
        previousNotes,
        addNote,
        loading,
        error,
        userId,
        setAuthUserId,
        fetchPreviousNotes,
      }}
    >
      {children}
    </NotesContext.Provider>
  );
}
