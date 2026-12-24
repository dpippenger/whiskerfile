import { useEffect, useRef, useState } from "react";
import { MAX_MESSAGES, type ChatInput, type SavedTurn } from "../../shared/chat";
import { localToday } from "../../shared/dates";
import type { Units } from "../../shared/records";
import { streamChat } from "./chat-stream";

/** A question and as much of its answer as has arrived. */
export type Turn = {
  id: number;
  question: string;
  answer: string;
  state: "answering" | "done" | "stopped" | "failed";
  /** What is going on while it is being answered, such as "Reading lab results…". */
  activity: string;
  /** Why it failed. */
  error: Error | null;
};

const THINKING = "Thinking…";
const ANSWERING = "Answering…";

/** How many earlier questions fit in a request beside the new one, each with its answer. */
const MAX_EARLIER = Math.floor((MAX_MESSAGES - 1) / 2);

/** The turns that can be sent: a question that got no answer at all would break the taking of turns. */
const answered = (turns: Turn[]) => turns.filter((t) => t.answer.trim());

function messages(earlier: Turn[], question: string): ChatInput["messages"] {
  return [
    ...answered(earlier)
      .slice(-MAX_EARLIER)
      .flatMap((t) => [
        { role: "user" as const, text: t.question },
        { role: "assistant" as const, text: t.answer },
      ]),
    { role: "user", text: question },
  ];
}

/** Only a settled turn is eligible for saving, never an in-flight answer. */
export function useChat(onFinish: (turns: SavedTurn[]) => void) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const nextId = useRef(0);
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [],
  );

  const last = turns.at(-1);
  const busy = last?.state === "answering";

  /** Puts a question after the `earlier` turns and follows its answer to the end. */
  const run = async (petId: number, units: Units, earlier: Turn[], question: string) => {
    const controller = new AbortController();
    request.current = controller;
    const id = nextId.current++;
    // By id, so what still arrives for a conversation that was cleared changes nothing.
    const update = (values: Partial<Turn>) =>
      setTurns((all) => all.map((t) => (t.id === id ? { ...t, ...values } : t)));
    setTurns([...earlier, { id, question, answer: "", state: "answering", activity: THINKING, error: null }]);

    let answer = "";
    let lookedUp = false;
    const finish = (state: SavedTurn["state"], error: Error | null = null) => {
      if (request.current !== controller) return;
      request.current = null;
      update({ state, error });
      onFinish([...transcript(earlier), { question, answer, state }]);
    };
    const input: ChatInput = {
      messages: messages(earlier, question),
      today: localToday(),
      weightUnit: units.weight,
      temperatureUnit: units.temperature,
    };
    try {
      for await (const event of streamChat(petId, input, controller.signal)) {
        if (event.type === "tool") {
          lookedUp = true;
          update({ activity: `${event.label}…` });
        } else {
          // What is written before and after looking something up are paragraphs of their own.
          if (lookedUp && answer) answer += "\n\n";
          lookedUp = false;
          answer += event.text;
          update({ answer, activity: ANSWERING });
        }
      }
      if (!answer.trim()) throw new Error("No answer came back. Try again.");
      finish("done");
    } catch (error) {
      if (controller.signal.aborted) finish("stopped");
      else finish("failed", error as Error);
    }
  };

  return {
    turns,
    busy,
    /** Whether the conversation has grown past what is sent with a new question. */
    tooLong: answered(turns).length > MAX_EARLIER,
    ask: (petId: number, units: Units, question: string) => void run(petId, units, turns, question),
    /** Asks the last question again, in place of the answer that failed or was stopped. */
    retry: (petId: number, units: Units) => last && void run(petId, units, turns.slice(0, -1), last.question),
    stop: () => request.current?.abort(),
    replace: (history: SavedTurn[] = []) => {
      request.current?.abort();
      request.current = null;
      setTurns(history.map((turn) => ({ ...turn, id: nextId.current++, activity: "", error: null })));
    },
  };
}

/** Only the text and completion status belong to the saved conversation. */
export function transcript(turns: Turn[]): SavedTurn[] {
  return turns.flatMap(({ question, answer, state }) => (state === "answering" ? [] : [{ question, answer, state }]));
}
