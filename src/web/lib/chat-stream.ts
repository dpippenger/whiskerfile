import type { ChatEvent, ChatInput } from "../../shared/chat";
import { ApiError, refusal } from "./api";

const CUT_OFF = "The connection was lost before the answer was finished. Try again.";

/** What the server said when it had to stop part way through an answer. */
class AnswerError extends Error {}

/** The lines of a UTF-8 stream, wherever its chunks happen to be cut. */
async function* lines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  // Holds back a character cut in half until its other half arrives.
  const decoder = new TextDecoder();
  let rest = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      rest += decoder.decode(value, { stream: !done });
      const complete = rest.split("\n");
      rest = complete.pop()!;
      yield* complete;
      if (done) break;
    }
    yield rest;
  } finally {
    // Closes the connection when the reader stops early. A stream that failed has nothing left to close.
    await reader.cancel().catch(() => {});
  }
}

/**
 * Asks about a pet and yields the answer as it is written: its text, and what
 * is being looked up. Returning means the answer is complete; one refused,
 * stopped by the server or cut off throws, with a message to show.
 */
export async function* streamChat(
  petId: number,
  input: ChatInput,
  signal: AbortSignal,
): AsyncGenerator<Extract<ChatEvent, { type: "text" | "tool" }>> {
  try {
    const res = await fetch(`/api/pets/${petId}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal,
    });
    if (!res.ok) throw await refusal(res);
    for await (const line of lines(res.body!)) {
      if (!line.trim()) continue;
      const event = JSON.parse(line) as ChatEvent;
      if (event.type === "done") return;
      if (event.type === "error") throw new AnswerError(event.message);
      yield event;
    }
  } catch (error) {
    if (signal.aborted || error instanceof ApiError || error instanceof AnswerError) throw error;
    // No connection, one that broke, or a proxy's page in place of the stream.
    throw new Error(CUT_OFF, { cause: error });
  }
  // Ended without saying so: what arrived may be half an answer, and must not pass for a whole one.
  throw new Error(CUT_OFF);
}
