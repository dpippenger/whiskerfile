import { afterEach, expect, spyOn, test } from "bun:test";
import { DEFAULT_PROMPT } from "../../shared/ai";
import type { ChatEvent } from "../../shared/chat";
import { AiError, type Chat, type ChatPiece, type ChatRequest } from "../ai/provider";
import { NO_KEY } from "../ai/settings";
import { fakeAi, startApi } from "../test-support";
import { streamAnswer } from "./chat";

const errors = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => {
  errors.mockClear();
});

const PET = {
  name: "Miso",
  species: "cat",
  breed: null,
  sex: "female",
  reproductive: "altered",
  dob: null,
  dobEstimated: false,
  coatColor: null,
  eyeColor: null,
  microchip: null,
  chipRegistryId: null,
  photoFileId: null,
  vetId: null,
  notes: null,
  deceasedOn: null,
};
const BODY = {
  messages: [{ role: "user", text: "How is she?" }],
  today: "2026-11-26",
  weightUnit: "lb",
  temperatureUnit: "f",
};
const text = (value: string): ChatPiece => ({ type: "text", text: value });

/** The API with one pet and a provider whose chat is `chat`; without one, no key. */
async function start(chat?: Chat) {
  const api = await startApi(chat && { connectAi: fakeAi({ chat }) });
  const { id } = (await (await api.call("/api/pets", { method: "POST", body: PET })).json()) as { id: number };
  const ask = (body: object = BODY, pet: number | string = id) =>
    api.call(`/api/pets/${pet}/chat`, { method: "POST", body });
  return { ...api, id, ask };
}
const parse = (body: string) =>
  body
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ChatEvent);

test("an answer is streamed as one event a line, from the conversation, the rules and the household's prompt", async () => {
  const requests: ChatRequest[] = [];
  const { ask, call, timeouts } = await start(async function* (request) {
    requests.push(request);
    yield { type: "tool", label: "Reading visits" };
    yield text("She is\nwell.");
  });
  const res = await ask();
  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Type")).toBe("application/x-ndjson");
  expect(parse(await res.text())).toEqual([
    { type: "tool", label: "Reading visits" },
    { type: "text", text: "She is\nwell." },
    { type: "done" },
  ]);
  // No limit of the server's own on how long an answer may take.
  expect(timeouts).toEqual([0]);
  expect(requests[0]!.messages).toEqual([{ role: "user", text: "How is she?" }]);
  expect(requests[0]!.system).toStartWith(DEFAULT_PROMPT);
  expect(requests[0]!.system).toContain('"name":"Miso"');

  const settings = { provider: "anthropic", model: "claude-opus-5-6", effort: "high", prompt: "Be brief." };
  await call("/api/ai/settings", { method: "PUT", body: settings });
  await (await ask()).text();
  expect(requests[1]!.system).toStartWith("Be brief.\n\n# Set by Whiskerfile");
});

test("a request that can't be answered is refused before the stream begins", async () => {
  const { ask, id } = await start(async function* () {
    yield text("Never");
  });
  expect((await ask(BODY, 99)).status).toBe(404);
  expect((await ask(BODY, "x")).status).toBe(404);
  const invalid = await ask({ ...BODY, messages: [{ role: "assistant", text: "Hi" }], today: "soon" });
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toMatchObject({ fields: { messages: expect.any(String), today: "Use a valid date" } });

  const without = await start();
  const noKey = await without.ask(BODY, id);
  expect(noKey.status).toBe(501);
  expect(await noKey.json()).toEqual({ error: NO_KEY });
});

test("a failure part way ends the stream with its message; an unexpected one keeps its words to itself", async () => {
  const failing = (err: Error) =>
    start(async function* () {
      yield text("Her");
      throw err;
    });
  const busy = await failing(new AiError("Anthropic is busy. Try again in a minute.", 503));
  expect(parse(await (await busy.ask()).text())).toEqual([
    { type: "text", text: "Her" },
    { type: "error", message: "Anthropic is busy. Try again in a minute." },
  ]);
  // The operator can see it too.
  expect(errors.mock.calls).toEqual([["Answering failed:", "Anthropic is busy. Try again in a minute."]]);
  errors.mockClear();

  const bug = await failing(new TypeError("Creatinine 2.9 is not iterable"));
  expect(parse(await (await bug.ask()).text()).at(-1)).toEqual({ type: "error", message: "Answering failed" });
  expect(errors.mock.calls).toEqual([["Answering failed:", "TypeError"]]);
});

/** An answer that waits to be stopped, and what it was stopped with. */
function waiting() {
  const stopped = Promise.withResolvers<AbortSignal>();
  const answer = async function* (signal: AbortSignal): AsyncGenerator<ChatPiece, void> {
    yield text("Her");
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
    stopped.resolve(signal);
    throw signal.reason;
  };
  return { answer, stopped: stopped.promise };
}

test("the browser going away stops the answer, and is no failure", async () => {
  const cancelled = waiting();
  const reader = streamAnswer(new AbortController().signal, cancelled.answer).body!.getReader();
  await reader.read();
  await reader.cancel();
  expect((await cancelled.stopped).aborted).toBe(true);

  const left = waiting();
  const request = new AbortController();
  const rest = streamAnswer(request.signal, left.answer).body!.getReader();
  await rest.read();
  request.abort();
  expect((await left.stopped).aborted).toBe(true);
  // Nothing after what was already written: there is no one to tell.
  expect((await rest.read()).done).toBe(true);
  expect(errors).not.toHaveBeenCalled();
});

test("empty lines keep a quiet stream open, and stop with it", async () => {
  const go = Promise.withResolvers<void>();
  const answer = async function* (): AsyncGenerator<ChatPiece, void> {
    await go.promise;
    yield text("Well.");
  };
  const reader = streamAnswer(new AbortController().signal, answer, 1).body!.getReader();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  expect([await read(), await read()]).toEqual(["\n", "\n"]);
  go.resolve();
  let rest = "";
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    rest += new TextDecoder().decode(chunk.value);
  }
  // Nothing follows the end: a heartbeat to a closed stream would throw.
  expect(rest).toEndWith('{"type":"text","text":"Well."}\n{"type":"done"}\n');
});
