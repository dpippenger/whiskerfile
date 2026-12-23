import { CircleStop, LoaderCircle, RotateCcw, SendHorizontal, SquarePen } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "wouter";
import type { PetSummary } from "../../server/routes/pets";
import { MAX_QUESTION } from "../../shared/chat";
import { ApiError } from "../lib/api";
import { usePagePet } from "../lib/page-pet";
import { usePets } from "../lib/queries";
import { useUnits } from "../lib/units";
import { useChat, type Turn } from "../lib/use-chat";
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
    <div className="space-y-2">
      {turn.answer && <Markdown text={turn.answer} />}
      {turn.state === "stopped" && <p className="text-xs text-muted-foreground">You stopped this answer.</p>}
      {cutShort && <p className="text-xs text-muted-foreground">This answer was not finished.</p>}
    </div>
  );
}

type Chat = ReturnType<typeof useChat>;

function ChatBody({
  chat,
  picked,
  setPicked,
  draft,
  setDraft,
  onClose,
}: {
  chat: Chat;
  picked: string | null;
  setPicked: (petId: string) => void;
  draft: string;
  setDraft: (text: string) => void;
  onClose: () => void;
}) {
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

  const follow = useCallback(() => {
    const view = scroller.current;
    if (!view || end.current === null) return;
    // Text can arrive after the reader has scrolled up and before the event that says so. The view also moves up by
    // itself, no further than its new end, when there is less to scroll.
    const left = Math.min(end.current, view.scrollHeight - view.clientHeight);
    if (view.scrollTop < left - NEAR_END) {
      end.current = null;
      return;
    }
    view.scrollTop = view.scrollHeight;
    end.current = view.scrollTop;
  }, []);
  useLayoutEffect(follow, [follow, turns]);
  useEffect(() => {
    // The view has no size until the dialog is shown, and changes it as the input grows.
    const resized = new ResizeObserver(follow);
    resized.observe(scroller.current!);
    return () => resized.disconnect();
  }, [follow]);

  const all = pets.data ?? [];
  const living = all.filter((p) => !p.deceasedOn);
  const petId = picked ?? onPage ?? (living.length === 1 ? String(living[0]!.id) : "");
  const pet = all.find((p) => String(p.id) === petId);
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
    if (busy) return;
    if (!question || tooLong) return input.current?.focus();
    withPet((id) => {
      chat.ask(id, units, question);
      setDraft("");
    });
  };
  const suggest = (text: string) => {
    // The button pressed is about to go. Not to the input, which would raise a phone's keyboard over the answer.
    scroller.current?.focus();
    withPet((id) => chat.ask(id, units, text));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // While an input method is composing, Enter picks a word.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex items-end gap-2">
        <Field
          label="Pet"
          htmlFor="chat-pet"
          error={noPet && !pet ? "Choose a pet first" : undefined}
          className="min-w-0 flex-1"
        >
          <Select
            id="chat-pet"
            ref={picker}
            value={pet ? petId : ""}
            invalid={noPet && !pet}
            onChange={(e) => {
              chat.clear();
              setNoPet(false);
              setPicked(e.target.value);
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
          <Button
            onClick={() => {
              chat.clear();
              input.current?.focus();
            }}
          >
            <SquarePen className="size-4" aria-hidden />
            New chat
          </Button>
        )}
      </div>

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
        {pets.data?.length === 0 && <p className="text-muted-foreground">Add a pet first.</p>}
        {turns.length === 0 && (
          <div className="space-y-4">
            <p className="text-muted-foreground">
              Ask about {pet ? `${pet.name}'s` : "a pet's"} health. Answers come from an AI that can read this pet's
              records but not change them, and it can be wrong. Your questions and the records it reads are sent to the
              AI provider chosen in Settings.
            </p>
            {pet && (
              <ul aria-label="Suggested questions" className="space-y-2">
                {suggestions(pet).map((text) => (
                  <li key={text}>
                    <button
                      type="button"
                      onClick={() => suggest(text)}
                      className="min-h-11 w-full rounded-lg border border-border-strong px-3 py-2 text-left transition duration-200 hover:bg-white/5"
                    >
                      {text}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {/* A log announces what is added to it. An answer joins it only once it is whole, so it is read out in one piece. */}
        <div role="log" aria-label="Conversation" className="space-y-4">
          {turns.map((turn) => (
            <Fragment key={turn.id}>
              <p className="ml-auto w-fit max-w-[85%] rounded-xl bg-white/10 px-3 py-2 break-words whitespace-pre-wrap">
                <span className="sr-only">You asked: </span>
                {turn.question}
              </p>
              {turn.state !== "answering" && (
                <Answer turn={turn} cutShort={turn.state === "failed" && (turn !== last || turn.answer !== "")} />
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

      <div className="space-y-2 pb-[env(safe-area-inset-bottom)]">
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
          className="flex items-end gap-2"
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
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            className="field-sizing-content max-h-40 min-h-11 resize-none py-3"
          />
          {/* Not disabled while answering: that would drop the keyboard's place in the panel. */}
          <Button type="submit" variant="primary" aria-disabled={busy} className="md:min-h-11 aria-disabled:opacity-50">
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
          <p className="text-xs text-warning">This chat is long, so its earliest questions are no longer sent along.</p>
        )}
        <p className="text-xs text-muted-foreground">
          Not saved: reloading, a new chat or another pet clears this conversation.
        </p>
      </div>
    </div>
  );
}

/**
 * A side panel, opened from any screen, for questions about one pet's health.
 * The conversation is held here, outside the dialog, so it lasts (and an
 * answer goes on being written) while the panel is closed and other screens
 * are open. It is never stored.
 */
export function ChatPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const chat = useChat();
  // Null until a pet is picked or asked about; until then it is the one whose page is open.
  const [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const close = () => {
    // With nothing asked there is nothing to hold on to: next time it starts on the page's pet again.
    if (chat.turns.length === 0) setPicked(null);
    onClose();
  };
  return (
    <Dialog open={open} onClose={close} title="Ask about a pet" side="wide" dismissible>
      <ChatBody chat={chat} picked={picked} setPicked={setPicked} draft={draft} setDraft={setDraft} onClose={close} />
    </Dialog>
  );
}
