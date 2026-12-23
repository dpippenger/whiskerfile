import { z } from "zod";
import { date } from "./fields";
import { TEMPERATURE_UNITS, WEIGHT_UNITS } from "./records";

// The chat about one pet, as the browser and the server exchange it. The
// browser sends recent context independently of any saved conversation.

export const MAX_MESSAGES = 60;
export const MAX_QUESTION = 4000;
/** Far longer than any answer: it only bounds what a request can make the server pass on. */
const MAX_ANSWER = 100_000;

const message = z.discriminatedUnion("role", [
  z.object({ role: z.literal("user"), text: z.string().trim().min(1).max(MAX_QUESTION) }),
  z.object({ role: z.literal("assistant"), text: z.string().trim().min(1).max(MAX_ANSWER) }),
]);

/** The body of `POST /api/pets/:id/chat`: the conversation so far, ending with the question to answer. */
export const chatInput = z.object({
  messages: z
    .array(message)
    .min(1)
    .max(MAX_MESSAGES)
    .refine(
      (messages) => messages.length % 2 === 1 && messages.every((m, i) => (m.role === "user") === (i % 2 === 0)),
      "Questions and answers must take turns, starting and ending with a question",
    ),
  // The browser's own date and units, so the answer speaks of the reader's today and in their units.
  today: date,
  weightUnit: z.enum(WEIGHT_UNITS),
  temperatureUnit: z.enum(TEMPERATURE_UNITS),
});
export type ChatInput = z.infer<typeof chatInput>;

/** One line of the reply, which is NDJSON. Empty lines between events only keep the connection open. */
export type ChatEvent =
  /** The next piece of the answer. */
  | { type: "text"; text: string }
  /** What is being looked up, such as "Reading lab results". */
  | { type: "tool"; label: string }
  | { type: "done" }
  /** The answer stopped here, and why. */
  | { type: "error"; message: string };

/** Only the visible transcript is saved, never provider errors, tool calls or a draft. */
const savedTurn = z
  .object({
    question: z.string().trim().min(1).max(MAX_QUESTION),
    answer: z.string().max(MAX_ANSWER),
    state: z.enum(["done", "stopped", "failed"]),
  })
  .refine((turn) => turn.state !== "done" || !!turn.answer.trim(), "A completed answer must have text");
export type SavedTurn = z.infer<typeof savedTurn>;

export const MAX_CHAT_TITLE = 100;
const title = z.string().trim().min(1).max(MAX_CHAT_TITLE);
const turns = z.array(savedTurn).min(1);
export const saveChat = z.object({ petId: z.int().positive(), title, turns });
export const updateChat = z.object({ revision: z.int().positive(), title, turns });
