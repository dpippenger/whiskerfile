import {
  Bookmark,
  ChevronRight,
  CircleStop,
  FlaskConical,
  History,
  LoaderCircle,
  Maximize2,
  MessagesSquare,
  Pencil,
  RotateCcw,
  Scale,
  SendHorizontal,
  Sparkles,
  SquarePen,
  Stethoscope,
  Syringe,
  Trash2,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation } from "wouter";
import type { PetSummary } from "../../server/routes/pets";
import { MAX_QUESTION } from "../../shared/chat";
import { ApiError } from "../lib/api";
import { usePagePet } from "../lib/page-pet";
import { useListedPets, usePets } from "../lib/queries";
import { useUnits } from "../lib/units";
import type { Turn } from "../lib/use-chat";
import { useConversation, type Conversation } from "../lib/use-conversation";
import { cn } from "../lib/utils";
import { ChatDialog, ChatHistory, type ChatAction } from "./chat-history";
import { PetPhoto } from "./pet-photo";
import { Markdown } from "./markdown";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Field, Select, Textarea } from "./ui/field";

/** First questions to offer. One for a pet that has passed away looks back only. */
const suggestions = ({ name, deceasedOn }: PetSummary) => [
  `How did ${name}'s weight change over time?`,
  `What stands out in ${name}'s latest lab results?`,
  ...(deceasedOn
    ? []
    : [`Which of ${name}'s vaccinations are due?`, `What should I ask the vet at ${name}'s next visit?`]),
];

/** How far from the end, in pixels, still counts as reading the end. */
const NEAR_END = 8;

/** An answer as far as it got, with a word on one that isn't whole. */
function Answer({ turn, cutShort }: { turn: Turn; cutShort: boolean }) {
  return (
    <div className="flex gap-3">
      {(turn.answer || turn.state === "stopped" || cutShort) && (
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
          <Sparkles className="size-4" aria-hidden />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-2 pt-0.5">
        {turn.answer && <Markdown text={turn.answer} />}
        {turn.state === "stopped" && <p className="text-xs text-muted-foreground">You stopped this answer.</p>}
        {cutShort && <p className="text-xs text-muted-foreground">This answer was not finished.</p>}
      </div>
    </div>
  );
}

function Welcome({
  full,
  all,
  pet,
  pending,
  choose,
  suggest,
}: {
  full: boolean;
  all: PetSummary[];
  pet: PetSummary | undefined;
  pending: boolean;
  choose: (id: string) => void;
  suggest: (text: string) => void;
}) {
  return (
    <div className={cn("space-y-4", full && "flex min-h-full flex-col justify-center py-3")}>
      {full && (
        <div className="space-y-3">
          {pet ? (
            <PetPhoto pet={pet} className="size-12 rounded-full ring-4 ring-primary/10 md:size-16" />
          ) : (
            <div className="grid size-12 place-items-center rounded-2xl bg-primary/15 text-primary">
              <Sparkles className="size-7" aria-hidden />
            </div>
          )}
          <h2 className="text-2xl font-semibold tracking-tight wrap-anywhere @2xl/main:text-3xl">
            {pet ? `Ask about ${pet.name}` : "Which pet would you like to discuss?"}
          </h2>
        </div>
      )}
      <p className="max-w-xl leading-relaxed text-muted-foreground">
        {full ? "" : `Ask about ${pet ? pet.name + "'s" : "a pet's"} health. `}
        AI can read this pet’s records but can’t change them. Your questions and the records it reads go to the AI
        provider in Settings. Answers can be wrong.
      </p>
      {full && !pet && (
        <ul aria-label="Choose a pet" className="grid grid-cols-1 gap-2 @2xl/main:grid-cols-2">
          {all.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={pending}
                onClick={() => choose(String(p.id))}
                className="flex min-h-16 w-full items-center gap-3 rounded-xl border border-border bg-card p-3 text-left font-medium transition hover:border-primary/50 hover:bg-card-hover"
              >
                <PetPhoto pet={p} className="size-10 rounded-full" />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {p.deceasedOn && <span className="text-xs text-muted-foreground">In memory</span>}
                <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {pet && (
        <ul aria-label="Suggested questions" className={cn("grid grid-cols-1 gap-2", full && "@2xl/main:grid-cols-2")}>
          {suggestions(pet).map((text, i) => {
            const Icon = [Scale, FlaskConical, Syringe, Stethoscope][i]!;
            return (
              <li key={text}>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => suggest(text)}
                  className={cn(
                    "flex h-full min-h-11 w-full items-center gap-3 rounded-xl border border-border-strong px-3 py-3 text-left leading-relaxed wrap-anywhere transition hover:border-primary/50 hover:bg-white/5",
                    full && "bg-card @2xl/main:p-4",
                  )}
                >
                  <Icon className="size-5 shrink-0 text-primary" aria-hidden />
                  {text}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ChatBody({ session, full, onClose }: { session: Conversation; full: boolean; onClose: () => void }) {
  const { chat, picked, setPicked, draft, setDraft, saved, pending, locked } = session;
  const [action, setAction] = useState<ChatAction | null>(null);
  const [, navigate] = useLocation();
  const pets = usePets();
  const onPage = usePagePet();
  const units = useUnits();
  const [noPet, setNoPet] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Where the view was left at the end of the conversation, to be kept there as it grows, or null once the
  // reader has scrolled away from it.
  const end = useRef<number | null>(0);
  const { turns, busy } = chat;
  const last = turns.at(-1);
  const empty = !turns.length;

  const follow = useCallback(() => {
    const view = scroller.current;
    if (!view) return;
    if (empty) {
      view.scrollTop = 0;
      end.current = 0;
      return;
    }
    if (end.current === null) return;
    // Text can arrive after the reader has scrolled up and before the event that says so. The view also moves up by
    // itself, no further than its new end, when there is less to scroll.
    const left = Math.min(end.current, view.scrollHeight - view.clientHeight);
    if (view.scrollTop < left - NEAR_END) {
      end.current = null;
      return;
    }
    view.scrollTop = view.scrollHeight;
    end.current = view.scrollTop;
  }, [empty]);
  useLayoutEffect(follow, [follow, turns, picked]);
  useEffect(() => {
    // The view has no size until the dialog is shown, and changes it as the input grows.
    const resized = new ResizeObserver(follow);
    if (scroller.current) resized.observe(scroller.current);
    return () => resized.disconnect();
  }, [follow]);

  const listed = useListedPets() ?? [];
  const living = listed.filter((p) => !p.deceasedOn);
  const petId = picked ?? onPage ?? (living.length === 1 ? String(living[0]!.id) : "");
  // The pet whose page is open, or whose saved chat it is, may be one that isn't listed.
  const pet = pets.data?.find((p) => String(p.id) === petId);
  const all = pet && !listed.includes(pet) ? [...listed, pet] : listed;
  const choosing = full && !pet && empty && !draft;
  const question = draft.trim();
  const tooLong = question.length > MAX_QUESTION;

  /** Runs `start` for the chosen pet, or says that one has to be chosen. */
  const withPet = (start: (id: number) => void) => {
    if (!pet) {
      setNoPet(true);
      picker.current?.focus();
      return;
    }
    // Held from here on, so opening another pet's page doesn't move the conversation to it.
    setPicked(String(pet.id));
    end.current = 0;
    start(pet.id);
  };
  const send = () => {
    if (busy || pending) return;
    if (!question || tooLong) return input.current?.focus();
    withPet((id) => {
      chat.ask(id, units, question);
      setDraft("");
    });
  };
  const suggest = (text: string) => {
    // The button pressed is about to go. Not to the input, which would raise a phone's keyboard over the answer.
    scroller.current?.focus();
    if (!pending) withPet((id) => chat.ask(id, units, text));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // While an input method is composing, Enter picks a word.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };

  const manage = (next: ChatAction | null) => {
    if (!session.unsaved) session.clearError();
    setAction(next);
  };

  const expand = !full && (
    <Button
      aria-label="Open full chat"
      title="Open full chat"
      className="px-3"
      onClick={() => {
        if (petId) setPicked(petId);
        onClose();
        navigate("/chat");
      }}
    >
      <Maximize2 className="size-4" aria-hidden />
      {!saved && <span className="max-sm:hidden">Full chat</span>}
    </Button>
  );

  if (saved && pets.data && !pet) {
    return (
      <div className="space-y-4 p-5">
        <p role="alert">This chat’s pet is no longer available.</p>
        <Button onClick={() => session.reset(null)}>Choose another pet</Button>
      </div>
    );
  }

  return (
    <div className={cn("flex h-full min-h-0 flex-col gap-4", full && "mx-auto w-full max-w-3xl p-4 @2xl/main:p-6")}>
      {!choosing && !saved && (
        <div className="flex flex-wrap items-end gap-2">
          <Field
            label="Pet"
            htmlFor="chat-pet"
            error={noPet && !pet ? "Choose a pet first" : undefined}
            className="min-w-28 flex-1"
          >
            <Select
              id="chat-pet"
              ref={picker}
              value={pet ? petId : ""}
              invalid={noPet && !pet}
              disabled={locked}
              onChange={(e) => {
                const next = e.target.value;
                if (turns.length || (pet && draft)) {
                  if (session.canLeave(full)) session.reset(next);
                } else setPicked(next);
                setNoPet(false);
              }}
            >
              <option value="">Choose a pet</option>
              {all.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          {turns.length > 0 && (
            <Button disabled={busy || pending} onClick={() => manage("Save chat")} className="px-3">
              <Bookmark className="size-4" aria-hidden />
              Save chat
            </Button>
          )}
          {expand}
        </div>
      )}
      {saved && (
        <div className="flex items-center gap-1 border-b border-border pb-3">
          {pet && <PetPhoto pet={pet} className="size-10 rounded-full" />}
          <div className="ml-1.5 min-w-0 flex-1">
            <h2 className="truncate text-base font-semibold" title={saved.title}>
              {saved.title}
            </h2>
            {pet && (
              <Link
                href={`/pets/${pet.id}`}
                onClick={onClose}
                className="inline-flex max-w-full items-center gap-1 text-sm text-primary hover:underline"
              >
                <span className="truncate">{pet.name}</span>
                <span className="sr-only">’s profile</span>
                <ChevronRight className="size-3.5 shrink-0" aria-hidden />
              </Link>
            )}
          </div>
          {expand}
          <Button
            variant="ghost"
            aria-label="Rename chat"
            title="Rename chat"
            onClick={() => manage("Rename chat")}
            disabled={locked}
            className="px-3"
          >
            <Pencil className="size-4" aria-hidden />
          </Button>
          <Button
            variant="ghost"
            aria-label="Delete chat"
            title="Delete chat"
            onClick={() => manage("Delete chat")}
            disabled={locked}
            className="px-3 hover:text-danger"
          >
            <Trash2 className="size-4" aria-hidden />
          </Button>
        </div>
      )}
      {action && <ChatDialog action={action} session={session} petId={Number(petId)} close={() => manage(null)} />}
      {!action && session.error && (
        <div role="alert" className="space-y-2 text-sm text-danger">
          <p>
            {session.unsaved && "Changes not saved. "}
            {session.error}
          </p>
          {saved && session.unsaved && (
            <div className="flex flex-wrap gap-2">
              <Button disabled={locked} onClick={() => void session.save(saved.petId, saved.title)}>
                Retry save
              </Button>
              <Button disabled={locked} onClick={() => manage("Save a copy")}>
                Save a copy
              </Button>
            </div>
          )}
        </div>
      )}
      <div
        ref={scroller}
        tabIndex={-1}
        onScroll={(e) => {
          const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
          end.current = scrollHeight - scrollTop - clientHeight < NEAR_END ? scrollTop : null;
        }}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain focus:outline-none"
      >
        {pets.error && <p className="text-danger">{pets.error.message}</p>}
        {pets.data?.length === 0 && (
          <p className="text-muted-foreground">
            Add a pet first.{" "}
            <Link href="/pets/new" className="text-primary hover:underline" onClick={onClose}>
              Add pet
            </Link>
          </p>
        )}
        {!!pets.data?.length && all.length === 0 && (
          <p className="text-muted-foreground">
            Pets that have passed away are hidden. You can show them in{" "}
            <Link href="/settings" className="text-primary hover:underline" onClick={onClose}>
              Settings
            </Link>
            , or ask about one from its own page.
          </p>
        )}
        {pets.isPending && <p className="text-muted-foreground">Loading pets…</p>}
        {empty && all.length > 0 && (
          <Welcome
            full={full}
            all={all}
            pet={pet}
            pending={pending}
            choose={(id) => {
              setPicked(id);
              setNoPet(false);
            }}
            suggest={suggest}
          />
        )}
        {/* A log announces what is added to it. An answer joins it only once it is whole, so it is read out in one piece. */}
        <div role="log" aria-label="Conversation" className="space-y-5 empty:hidden">
          {turns.map((turn) => (
            <Fragment key={turn.id}>
              <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-primary/15 px-4 py-3 wrap-anywhere whitespace-pre-wrap">
                <span className="sr-only">You asked: </span>
                {turn.question}
              </p>
              {turn.state !== "answering" && (
                <Answer
                  turn={turn}
                  cutShort={turn.state === "failed" && (turn !== last || turn.answer !== "" || !turn.error)}
                />
              )}
            </Fragment>
          ))}
        </div>
        {busy && last!.answer && <Answer turn={last!} cutShort={false} />}
        {last?.error && (
          <div role="alert" className="space-y-1 rounded-lg border border-danger/30 bg-danger/5 p-3">
            <p>{last.error.message}</p>
            {last.error instanceof ApiError && last.error.status === 501 && (
              <Link
                href="/settings"
                onClick={onClose}
                className="inline-flex min-h-11 items-center text-primary hover:underline md:min-h-0"
              >
                Open Settings
              </Link>
            )}
          </div>
        )}
        {(last?.state === "failed" || last?.state === "stopped") && (
          <Button
            disabled={pending}
            onClick={() => {
              scroller.current?.focus();
              withPet((id) => chat.retry(id, units));
            }}
          >
            <RotateCcw className="size-4" aria-hidden />
            Try again
          </Button>
        )}
      </div>

      {!choosing && (
        <div className={cn("space-y-2", !full && "pb-[env(safe-area-inset-bottom)]")}>
          <div className="flex items-center gap-2">
            {busy && <LoaderCircle className="size-4 shrink-0 text-primary motion-safe:animate-spin" aria-hidden />}
            {/* Always here: only a change to what is already on the page is announced. */}
            <p role="status" className="line-clamp-2 min-w-0 flex-1 text-muted-foreground">
              {busy && last!.activity}
            </p>
            {busy && (
              <Button
                onClick={() => {
                  chat.stop();
                  input.current?.focus();
                }}
              >
                <CircleStop className="size-4" aria-hidden />
                Stop
              </Button>
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
            className="flex items-end gap-2 rounded-2xl border border-border-strong bg-card p-2 shadow-sm focus-within:border-primary"
          >
            <Textarea
              id="chat-question"
              // The attribute itself, which React's autoFocus doesn't set: an opening dialog looks for it.
              ref={(el) => {
                input.current = el;
                el?.setAttribute("autofocus", "");
              }}
              aria-label="Your question"
              placeholder={pet ? `Ask about ${pet.name}` : "Ask a question"}
              enterKeyHint="send"
              rows={1}
              value={draft}
              invalid={tooLong}
              onChange={(e) => {
                if (pet && !picked) setPicked(petId);
                setDraft(e.target.value);
              }}
              onKeyDown={onKeyDown}
              className="field-sizing-content max-h-32 min-h-11 resize-none border-0 bg-transparent px-2 py-3 text-base placeholder:text-muted-foreground md:text-sm"
            />
            {/* Not disabled while answering: that would drop the keyboard's place in the panel. */}
            <Button
              type="submit"
              variant="primary"
              aria-disabled={busy || pending}
              className="min-h-11 rounded-xl md:min-h-11 aria-disabled:opacity-50"
            >
              <SendHorizontal className="size-4" aria-hidden />
              Send
            </Button>
          </form>
          {tooLong && (
            <p id="chat-question-error" className="text-xs text-danger">
              Too long by {(question.length - MAX_QUESTION).toLocaleString()} characters
            </p>
          )}
          {chat.tooLong && (
            <p className="text-xs text-warning">
              This chat is long, so its earliest questions are no longer sent along.
            </p>
          )}
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span aria-live="polite">
              {pending
                ? "Updating chat…"
                : saved && busy
                  ? "Will save when the answer ends"
                  : saved
                    ? session.unsaved
                      ? "Unsaved changes"
                      : "Saved to your account"
                    : "Temporary until you choose Save chat."}
            </span>
            {!full && turns.length > 0 && (
              <Button
                variant="ghost"
                disabled={locked}
                onClick={() => {
                  if (session.canLeave(false)) session.reset(petId);
                  input.current?.focus();
                }}
                className="shrink-0 px-2 text-xs"
              >
                <SquarePen className="size-4" aria-hidden />
                New chat
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** A single mounted session follows the reader from the quick panel to the full workspace. */
export function ChatPanel({ open, full, onClose }: { open: boolean; full: boolean; onClose: () => void }) {
  const session = useConversation();
  const { setPicked } = session;
  const idle = !session.chat.turns.length && !session.draft;
  const close = () => {
    if (idle) setPicked(null);
    onClose();
  };
  // Leaving the full page with nothing asked frees the pet, just as closing the panel does.
  const [wasFull, setWasFull] = useState(full);
  if (wasFull !== full) {
    setWasFull(full);
    if (!full && idle) setPicked(null);
  }
  if (!full)
    return (
      <Dialog open={open} onClose={close} title="Ask about a pet" side="wide" dismissible>
        <ChatBody session={session} full={false} onClose={onClose} />
      </Dialog>
    );

  return <ChatWorkspace session={session} onClose={onClose} />;
}

function ChatWorkspace({ session, onClose }: { session: Conversation; onClose: () => void }) {
  const [history, setHistory] = useState(false);
  const list = (
    <ChatHistory
      session={session}
      onSelect={async (chat) => {
        if (session.saved?.id === chat.id && session.saved.revision === chat.revision) {
          setHistory(false);
          return;
        }
        if (!session.canLeave(true)) return;
        setHistory(false);
        await session.resume(chat.id);
      }}
    />
  );
  return (
    <div className="flex h-[calc(100dvh-7rem-env(safe-area-inset-bottom))] min-h-96 flex-col md:h-dvh">
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2 md:px-6 md:py-4">
        <MessagesSquare className="size-6 shrink-0 text-primary max-[360px]:hidden" aria-hidden />
        <h1 className="mr-auto text-lg font-semibold md:text-xl">Pet chat</h1>
        <Button
          variant="ghost"
          aria-label="Saved chats"
          title="Saved chats"
          onClick={() => setHistory(true)}
          className="px-3 @4xl/main:hidden"
        >
          <History className="size-5" aria-hidden />
          <span className="max-sm:hidden">Saved chats</span>
        </Button>
        <Button
          variant="primary"
          disabled={session.locked}
          onClick={() => {
            if (session.canLeave(true)) session.reset(null);
          }}
          className="px-3"
        >
          <SquarePen className="size-4" aria-hidden />
          New chat
        </Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          <ChatBody key={session.saved?.id ?? "temporary"} session={session} full onClose={onClose} />
        </div>
        <aside
          aria-label="Saved chats"
          className="hidden w-72 shrink-0 flex-col gap-4 border-l border-border bg-background-secondary p-4 @4xl/main:flex"
        >
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <History className="size-4 text-primary" aria-hidden />
            Saved chats
          </h2>
          {!history && list}
        </aside>
      </div>
      <Dialog open={history} onClose={() => setHistory(false)} title="Saved chats" dismissible side>
        <div className="flex h-full flex-col">{list}</div>
      </Dialog>
    </div>
  );
}
