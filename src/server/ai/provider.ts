import type { AiProvider } from "../../shared/ai";
import type { ChatEvent, ChatInput } from "../../shared/chat";
import type { Extraction } from "../../shared/lab-import";
import type { ToolContent } from "../tools/tool";

/** A lab document as stored: PDF or one of the image types both providers read. */
export type LabDocument = { bytes: Uint8Array; mime: string };

/**
 * Reads a lab document into results as printed, matched against the catalog's
 * codes. `signal` stops the reading when the request it serves goes away.
 */
export type ReadLab = (
  doc: LabDocument,
  catalog: { code: string; name: string }[],
  signal?: AbortSignal,
) => Promise<Extraction>;

/** Something a chat may look up. `run` checks the model's arguments itself and throws a ToolError the model can act on. */
export type ChatTool = {
  name: string;
  description: string;
  /** What the reader is told is being read, such as "lab reports". */
  label: string;
  /** The arguments, as a JSON schema. */
  schema: Record<string, unknown>;
  run: (args: unknown, signal: AbortSignal) => Promise<ToolContent[]>;
};

export type ChatRequest = {
  system: string;
  /** Ends with the question to answer. */
  messages: ChatInput["messages"];
  tools: ChatTool[];
  signal: AbortSignal;
};

/** A piece of an answer, or word of what is being read for it. */
export type ChatPiece = Extract<ChatEvent, { type: "text" | "tool" }>;

/** Answers a question about a pet as it is written. Ending means the answer is whole; anything else throws. */
export type Chat = (request: ChatRequest) => AsyncGenerator<ChatPiece, void>;

/** How long listing the models may take; Settings waits for it. */
export const LIST_TIMEOUT_MS = 15_000;

/** What the app asks of a provider, the same for each. Failures are AiErrors. */
export type AiClient = {
  readLab: ReadLab;
  chat: Chat;
  /** The ids of the models this key can use, newest first; also how a refused key is found out. */
  listModels: (signal?: AbortSignal) => Promise<string[]>;
};

export type ConnectAi = (options: { provider: AiProvider; model: string; effort: string; apiKey: string }) => AiClient;

/**
 * A failure to tell the user about, with the HTTP status to answer with. The
 * server's log gets the message, unless there is a `cause`: then it gets the
 * kind of that instead. So one that repeats a provider's own words, which can
 * hold anything, needs a cause.
 */
export class AiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    cause?: unknown,
  ) {
    super(message, { cause });
  }
}
