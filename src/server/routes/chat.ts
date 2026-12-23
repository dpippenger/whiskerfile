import { eq } from "drizzle-orm";
import { chatInput, type ChatEvent } from "../../shared/chat";
import { explained } from "../ai/errors";
import type { ChatPiece } from "../ai/provider";
import { loadAi, NO_KEY } from "../ai/settings";
import { petTools, systemPrompt } from "../chat";
import { pets } from "../db/schema";
import { error, parseJson, petParam, type AppContext, type Authed } from "../http";
import { readTools } from "../tools/read";
import { isPetFile } from "../tools/records";

/** Well under the silence, of about two minutes, after which Cloudflare gives up on a reply. */
const HEARTBEAT_MS = 15_000;

/**
 * An answer as NDJSON, one ChatEvent a line, sent as it is written. Empty
 * lines keep the connection open while the model thinks. When the browser goes
 * away the signal given to `answer` ends the work, so it stops being billed.
 */
export function streamAnswer(
  request: AbortSignal,
  answer: (signal: AbortSignal) => AsyncIterable<ChatPiece>,
): Response {
  const closed = new AbortController();
  const signal = AbortSignal.any([request, closed.signal]);
  const encoder = new TextEncoder();

  const write = async (controller: ReadableStreamDefaultController<Uint8Array>) => {
    const send = (line: string) => {
      if (!signal.aborted) controller.enqueue(encoder.encode(`${line}\n`));
    };
    const event = (value: ChatEvent) => send(JSON.stringify(value));
    const heartbeat = setInterval(send, HEARTBEAT_MS, "");
    try {
      for await (const piece of answer(signal)) event(piece);
      event({ type: "done" });
    } catch (err) {
      // Once the reader has gone, whatever that broke is no failure.
      if (!signal.aborted) event({ type: "error", message: explained(err, "Answering").message });
    } finally {
      clearInterval(heartbeat);
      if (!closed.signal.aborted) controller.close();
    }
  };

  return new Response(
    new ReadableStream<Uint8Array>({
      start: (controller) => void write(controller),
      cancel: () => closed.abort(),
    }),
    // cloudflared passes this content type on line by line instead of buffering it.
    { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } },
  );
}

export function chatRoutes(ctx: AppContext, authed: Authed) {
  return {
    // Answers a question about one pet from its records. Only the separate saved chat routes persist history.
    "/api/pets/:id/chat": {
      POST: authed<"/api/pets/:id/chat">(async (req, user, server) => {
        const petId = petParam(ctx.db, req.params.id);
        const pet = petId && ctx.db.select().from(pets).where(eq(pets.id, petId)).get();
        if (!pet) return error(404, "Pet not found");
        const parsed = await parseJson(req, chatInput);
        if ("response" in parsed) return parsed.response;
        const ai = await loadAi(ctx);
        if (!ai) return error(501, NO_KEY);

        const { messages, today } = parsed.data;
        const system = systemPrompt(ai.settings.prompt, pet, parsed.data);
        const tools = petTools(
          // The reader's day, as in the prompt: the server's can be another.
          readTools(ctx, () => today),
          {
            pet,
            user,
            isPetFile: (fileId) => isPetFile(ctx.db, pet.id, fileId),
          },
        );
        // Bun would close the connection after 10 quiet seconds; the answer has its own deadline.
        server.timeout(req, 0);
        return streamAnswer(req.signal, (signal) => ai.client.chat({ system, messages, tools, signal }));
      }),
    },
  };
}
