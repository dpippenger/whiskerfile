import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ChatSummary, SavedChat } from "../../server/routes/saved-chats";
import type { SavedTurn } from "../../shared/chat";
import { api, ApiError } from "./api";
import { transcript, useChat } from "./use-chat";

/** The panel and the full page share one conversation, even while neither is visible. */
export function useConversation() {
  const client = useQueryClient();
  const [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saved, setSaved] = useState<ChatSummary | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState(false);

  const refresh = () => void client.invalidateQueries({ queryKey: ["chats"] });
  // Await one operation at a time, so a slow reply can't replace a different conversation.
  const perform = async (work: () => Promise<void>) => {
    setPending(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) refresh();
      setError((err as Error).message);
      return false;
    } finally {
      setPending(false);
    }
  };

  const write = (petId: number, title: string, turns: SavedTurn[], current: ChatSummary | null) =>
    perform(async () => {
      const result = current
        ? await api<ChatSummary>(`/chats/${current.id}`, {
            method: "PUT",
            body: { revision: current.revision, title, turns },
          })
        : await api<ChatSummary>("/chats", { method: "POST", body: { petId, title, turns } });
      setSaved(result);
      setUnsaved(false);
      refresh();
    });

  const chat = useChat((turns) => {
    if (saved) {
      setUnsaved(true);
      void write(saved.petId, saved.title, turns, saved);
    }
  });

  const reset = (petId: string | null) => {
    chat.replace();
    setPicked(petId);
    setSaved(null);
    setDraft("");
    setError(null);
    setUnsaved(false);
  };

  return {
    chat,
    saved,
    picked,
    setPicked,
    draft,
    setDraft,
    reset,
    pending,
    error,
    unsaved,
    clearError: () => setError(null),
    canLeave: (protectTemporary: boolean) =>
      !(unsaved || draft.trim() || (protectTemporary && !saved && chat.turns.length)) ||
      window.confirm("Discard your unsaved messages?"),
    // Once saved, stop a stream before switching so the partial answer can be saved first.
    locked: pending || (!!saved && chat.busy),
    save: (petId: number, title: string, copy = false) =>
      write(petId, title, transcript(chat.turns), copy ? null : saved),
    resume: (id: number) =>
      perform(async () => {
        const { turns, ...summary } = await api<SavedChat>(`/chats/${id}`);
        chat.replace(turns);
        setPicked(String(summary.petId));
        setSaved(summary);
        // Only the draft that was given up for this chat goes, not one typed while it loaded.
        setDraft((now) => (now === draft ? "" : now));
        setUnsaved(false);
      }),
    remove: (current: ChatSummary) =>
      perform(async () => {
        await api(`/chats/${current.id}`, { method: "DELETE" });
        reset(String(current.petId));
        refresh();
      }),
  };
}

export type Conversation = ReturnType<typeof useConversation>;
