import { PROVIDER_LABEL, type AiProvider } from "../../shared/ai";
import { ToolError, type ToolContent } from "../tools/tool";
import { kind } from "./errors";
import { AiError, type ChatPiece, type ChatRequest, type ChatTool } from "./provider";

// What answering a question has in common whichever provider answers it: the
// model asks for records, is given them, and asks again or answers. Every
// part of that is bounded, and it ends in an answer or an AiError.

/** Requests to the provider for one question. The last must be the answer. */
const MAX_ROUNDS = 12;
/** For the whole question. The reader sees what is going on and can stop it, so this only ends what is stuck. */
const TIMEOUT_MS = 10 * 60_000;
/** Lookups run for one round; more at once is a model gone astray. */
const MAX_CALLS = 10;
/** Text read for one question, in characters: about 75,000 tokens, which leaves room in the smallest model's context. */
const MAX_READ_TEXT = 300_000;
/** Images read for one question, in base64. One lookup can bring 12 MB of scanned pages, and every round sends them all again. */
const MAX_READ_IMAGE_DATA = 20 * 1024 * 1024;
/** With more than this in a request, Anthropic refuses any over 3,000 pixels a side, as a phone's photo is. */
const MAX_READ_IMAGES = 20;
/** The longest answer, in characters: under what the browser may send back as part of the conversation (MAX_ANSWER). */
const MAX_WRITTEN = 90_000;

/** Room for the thinking and the answer in each request, within what every current model allows. */
export const CHAT_MAX_TOKENS = 32_000;

/** Told to the model with the last results it gets. */
export const LAST_ROUND =
  "That was the last lookup for this question. Answer now from what you have read, and say what you could not check.";

export type ToolCall = { id: string; name: string; args: unknown };
export type ToolResult = { id: string; content: ToolContent[]; failed: boolean };

/**
 * One request to the provider, adding the `results` of the calls it made last
 * time. Yields the answer's text and returns the calls it makes now, none once
 * it has answered, or "paused" to be asked to go on. On the `last` round no
 * calls may be made.
 */
export type Ask = (round: {
  results: ToolResult[];
  last: boolean;
  signal: AbortSignal;
}) => AsyncGenerator<ChatPiece, ToolCall[] | "paused">;

export const declinedAnswer = (provider: AiProvider) =>
  new AiError(`${PROVIDER_LABEL[provider]} declined to answer this. Try asking in another way, or ask your vet.`, 422);
export const answerCutOff = () =>
  new AiError(
    "The answer was cut off because it got too long. Ask about less at a time, or choose a lower effort in Settings.",
    422,
  );
export const chatTooLong = () =>
  new AiError("This is more than the model can take in at once. Start a new chat, or ask about less at a time.", 422);
const noAnswer = (provider: AiProvider) =>
  new AiError(`${PROVIDER_LABEL[provider]} gave no answer. Try again, or ask in another way.`, 502);
const tookTooLong = (provider: AiProvider) =>
  new AiError(
    `${PROVIDER_LABEL[provider]} took too long to answer. Try again, or choose a lower effort in Settings.`,
    504,
  );

/** Answers a question with as many rounds of lookups as it takes, within the limits above. */
export async function* chatLoop(
  provider: AiProvider,
  { tools, signal: stopped }: ChatRequest,
  ask: Ask,
  deadline = AbortSignal.timeout(TIMEOUT_MS),
): AsyncGenerator<ChatPiece, void> {
  let answered = false;
  let written = 0;
  const asking: Ask = (round) => {
    // What was written before a lookup only led up to it, whatever became of the lookup.
    if (round.results.length > 0) answered = false;
    return ask(round);
  };
  try {
    for await (const piece of rounds(provider, tools, asking, AbortSignal.any([stopped, deadline]))) {
      if (piece.type === "text") {
        written += piece.text.length;
        if (written > MAX_WRITTEN) throw answerCutOff();
        answered ||= piece.text.trim() !== "";
      }
      yield piece;
    }
  } catch (err) {
    // However the SDK or a tool put it, the deadline is what ended it.
    if (deadline.aborted && !stopped.aborted) throw tookTooLong(provider);
    throw err;
  }
  if (!answered) throw noAnswer(provider);
}

async function* rounds(
  provider: AiProvider,
  tools: ChatTool[],
  ask: Ask,
  signal: AbortSignal,
): AsyncGenerator<ChatPiece, void> {
  const room = { text: MAX_READ_TEXT, imageData: MAX_READ_IMAGE_DATA, images: MAX_READ_IMAGES };
  let results: ToolResult[] = [];
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const calls = yield* ask({ results, last: round === MAX_ROUNDS, signal });
    if (calls === "paused") {
      results = [];
      continue;
    }
    if (calls.length === 0) return;
    const labels = new Set(calls.flatMap((call) => tools.find((t) => t.name === call.name)?.label ?? []));
    if (labels.size > 0) yield { type: "tool", label: `Reading ${[...labels].join(", ")}` };
    const ran = await Promise.all(
      calls.map(async (call, i) =>
        i < MAX_CALLS ? run(call, tools, signal) : failure(call, `Only ${MAX_CALLS} lookups can be made at a time.`),
      ),
    );
    results = ran.map((result) => admitted(result, room));
  }
  throw noAnswer(provider);
}

const failure = ({ id }: { id: string }, text: string): ToolResult => ({
  id,
  failed: true,
  content: [{ type: "text", text }],
});

/** Runs one call. What goes wrong is told to the model, which can ask again or say what it couldn't check. */
async function run(call: ToolCall, tools: ChatTool[], signal: AbortSignal): Promise<ToolResult> {
  const tool = tools.find((t) => t.name === call.name);
  if (!tool) return failure(call, "There is no such tool.");
  try {
    return { id: call.id, failed: false, content: await tool.run(call.args, signal) };
  } catch (err) {
    signal.throwIfAborted();
    if (err instanceof ToolError) return failure(call, err.message);
    // Never its message, which can hold what was read.
    console.error(`${tool.name} failed in a chat:`, kind(err));
    return failure(call, "This could not be looked up. Say in the answer that it could not be checked.");
  }
}

type Room = { text: number; imageData: number; images: number };

/** A result, if there is still room for it, taken off the `room` left; whole or not at all, so none is misread. */
function admitted(result: ToolResult, room: Room): ToolResult {
  const size: Room = { text: 0, imageData: 0, images: 0 };
  for (const part of result.content) {
    if (part.type === "text") size.text += part.text.length;
    else {
      size.imageData += part.data.length;
      size.images++;
    }
  }
  if (size.text > room.text || size.imageData > room.imageData || size.images > room.images) {
    return failure(
      result,
      "Not shown: together with what was already read, this is too much for one answer. Ask for a shorter period or fewer pages, or answer from what you have and say what you could not check.",
    );
  }
  room.text -= size.text;
  room.imageData -= size.imageData;
  room.images -= size.images;
  return result;
}
