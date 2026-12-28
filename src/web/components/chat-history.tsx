import { useQuery } from "@tanstack/react-query";
import { Bookmark, Search } from "lucide-react";
import { useState } from "react";
import type { ChatSummary } from "../../server/routes/saved-chats";
import { MAX_CHAT_TITLE } from "../../shared/chat";
import { api } from "../lib/api";
import { useListedPets, useMe, usePets } from "../lib/queries";
import type { Conversation } from "../lib/use-conversation";
import { cn } from "../lib/utils";
import { PetPhoto } from "./pet-photo";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Field, Input } from "./ui/field";

export function ChatHistory({ session, onSelect }: { session: Conversation; onSelect: (chat: ChatSummary) => void }) {
  const [search, setSearch] = useState("");
  const me = useMe();
  const allPets = usePets();
  const pets = useListedPets();
  const history = useQuery({
    queryKey: ["chats", me.data?.id],
    enabled: !!me.data,
    queryFn: () => api<ChatSummary[]>("/chats"),
  });
  const names = new Map(pets?.map((p) => [p.id, p]));
  // A chat about a pet that isn't listed is left out with it.
  const all = history.data?.filter((chat) => names.has(chat.petId)) ?? [];
  const query = search.trim().toLowerCase();
  const matches = all.filter((chat) =>
    [chat.title, names.get(chat.petId)?.name].some((text) => text?.toLowerCase().includes(query)),
  );
  const error = me.error ?? history.error ?? allPets.error;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          type="search"
          aria-label="Search saved chats"
          placeholder="Search by title or pet"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-9 text-base placeholder:text-muted-foreground md:text-sm"
        />
      </div>
      {error ? (
        <p role="alert" className="text-danger">
          {error.message}
        </p>
      ) : history.isPending || !pets ? (
        <p className="text-muted-foreground">Loading chats…</p>
      ) : history.data?.length === 0 ? (
        <div className="space-y-2 py-8 text-center">
          <Bookmark className="mx-auto mb-3 size-6 text-primary" aria-hidden />
          <p className="font-medium">No saved chats yet</p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            After your first question, choose Save chat to keep the conversation here.
          </p>
        </div>
      ) : all.length === 0 ? (
        <p className="leading-relaxed text-muted-foreground">
          Chats about pets that have passed away are hidden. You can show them in Settings.
        </p>
      ) : matches.length === 0 ? (
        <p className="text-muted-foreground">No matching chats.</p>
      ) : (
        <ul className="min-h-0 space-y-1 overflow-y-auto overscroll-contain p-1">
          {matches.map((chat) => {
            const pet = names.get(chat.petId);
            return (
              <li key={chat.id}>
                <button
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl border border-transparent px-3 py-3 text-left transition hover:bg-elevated",
                    session.saved?.id === chat.id && "border-primary/20 bg-primary/10",
                  )}
                  aria-current={session.saved?.id === chat.id ? "true" : undefined}
                  disabled={session.locked}
                  onClick={() => onSelect(chat)}
                >
                  {pet && <PetPhoto pet={pet} className="size-9 rounded-full" />}
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 font-medium wrap-anywhere">{chat.title}</span>
                    <span className="mt-1 flex gap-2 text-xs text-muted-foreground">
                      <span className="truncate">{pet?.name}</span>
                      <time className="ml-auto shrink-0" dateTime={new Date(chat.updatedAt).toISOString()}>
                        {new Date(chat.updatedAt).toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </time>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export type ChatAction = "Save chat" | "Rename chat" | "Delete chat" | "Save a copy";

export function ChatDialog({
  action,
  session,
  petId,
  close,
}: {
  action: ChatAction;
  session: Conversation;
  petId: number;
  close: () => void;
}) {
  const { saved, chat, pending, error } = session;
  const [title, setTitle] = useState(
    saved?.title ?? chat.turns[0]!.question.replace(/\s+/g, " ").slice(0, MAX_CHAT_TITLE),
  );
  const deleting = action === "Delete chat";
  return (
    <Dialog open title={action} onClose={close}>
      <form
        className="space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (pending) return;
          const ok = deleting
            ? await session.remove(saved!)
            : await session.save(petId, title, action === "Save a copy");
          if (ok) close();
        }}
      >
        {deleting ? (
          <p className="wrap-anywhere">
            Delete “{saved!.title}” and all its messages? This cannot be undone. Existing backups may still contain a
            copy.
          </p>
        ) : (
          <>
            <Field label="Chat title" htmlFor="chat-title">
              <Input
                id="chat-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={MAX_CHAT_TITLE}
                required
              />
            </Field>
            {action !== "Rename chat" && (
              <p className="leading-relaxed text-muted-foreground">
                This conversation and future replies will be saved to your account. Household members who download a
                database backup can also read saved chats.
              </p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            className={deleting ? "bg-danger hover:bg-danger/90" : undefined}
            disabled={pending || !title.trim()}
          >
            {deleting ? "Confirm delete" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
