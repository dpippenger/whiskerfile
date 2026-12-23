import { afterEach, expect, jest, setSystemTime, spyOn, test } from "bun:test";
import { DEFAULT_PROMPT } from "../../shared/ai";
import type { ChatEvent } from "../../shared/chat";
import { AiError, type Chat, type ChatPiece, type ChatRequest } from "../ai/provider";
import { NO_KEY } from "../ai/settings";
import { fakeAi, startApi } from "../test-support";
import { streamAnswer } from "./chat";

const errors = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => {
  errors.mockClear();
  jest.useRealTimers();
  setSystemTime();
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
  jest.useFakeTimers();
  const go = Promise.withResolvers<void>();
  const answer = async function* (): AsyncGenerator<ChatPiece, void> {
    await go.promise;
    yield text("Well.");
  };
  const reader = streamAnswer(new AbortController().signal, answer).body!.getReader();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  jest.advanceTimersByTime(30_000);
  expect([await read(), await read()]).toEqual(["\n", "\n"]);
  go.resolve();
  let rest = "";
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    rest += new TextDecoder().decode(chunk.value);
  }
  expect(rest).toBe('{"type":"text","text":"Well."}\n{"type":"done"}\n');
  // None is left to beat on a closed stream.
  expect(jest.getTimerCount()).toBe(0);
});

test("the record tools read the pet in the path, its documents included, and no other pet's", async () => {
  let tools: ChatRequest["tools"] = [];
  const { ask, call, id } = await start(async function* (request) {
    tools = request.tools;
    yield text("Well.");
  });
  const add = async (path: string, body: unknown) =>
    ((await (await call(path, { method: "POST", body })).json()) as { id: number }).id;
  const zeus = await add("/api/pets", { ...PET, name: "Zeus" });
  /** Files a picture under a pet, of that name inside too, so that no two are stored as one. */
  const file = async (petId: number, name: string) => {
    const form = new FormData();
    form.append(
      "file",
      new File(
        ["\x89PNG\r\n\x1a\n", name].map((part) => Buffer.from(part, "latin1")),
        name,
      ),
    );
    const fileId = await add("/api/files", form);
    await add(`/api/pets/${petId}/attachments`, { fileId, date: "2026-11-01", label: name });
    return fileId;
  };
  const ours = await file(id, "miso.png");
  const theirs = await file(zeus, "zeus.png");
  await add(`/api/pets/${id}/measurements`, { kind: "weight", date: "2026-11-02", value: 4500 });
  await add(`/api/pets/${zeus}/measurements`, { kind: "weight", date: "2026-11-02", value: 6100 });

  await (await ask()).text();
  expect(tools.map((t) => t.name).sort()).toEqual([
    "get_pet",
    "list_appointments",
    "list_conditions",
    "list_doses",
    "list_files",
    "list_lab_reports",
    "list_lab_tests",
    "list_medications",
    "list_vaccinations",
    "list_visits",
    "list_vitals",
    "read_document",
  ]);
  const { signal } = new AbortController();
  const run = async (name: string, args: object = {}) =>
    JSON.stringify(await tools.find((t) => t.name === name)!.run(args, signal));
  expect(await run("list_vitals")).toContain("4.5");
  expect(await run("read_document", { fileId: ours })).toContain('"type":"image"');
  await expect(run("read_document", { fileId: theirs })).rejects.toThrow("No file of this pet");
  for (const tool of tools.filter((t) => t.name !== "read_document")) {
    expect(await run(tool.name)).not.toMatch(/zeus|6\.1/i);
  }
});

test("what is current and what is due go by the reader's day, not the server's", async () => {
  // It is already the 27th where the server is.
  setSystemTime(new Date(2026, 10, 27, 1));
  let tools: ChatRequest["tools"] = [];
  const { ask, call, id } = await start(async function* (request) {
    tools = request.tools;
    yield text("Well.");
  });
  const course = { startDate: "2026-11-20", endDate: "2026-11-26", dosesPerDay: 2 };
  const body = { drug: "Amoxicillin", dose: "", frequency: "", reason: "", notes: "", ...course };
  expect((await call(`/api/pets/${id}/medications`, { method: "POST", body })).status).toBe(201);
  const medications = async (today: string) => {
    await (await ask({ ...BODY, today })).text();
    const [part] = await tools.find((t) => t.name === "list_medications")!.run({}, new AbortController().signal);
    return (JSON.parse((part as { text: string }).text) as { records: object[] }).records;
  };
  expect(await medications("2026-11-26")).toMatchObject([{ state: "current", nextDoseDue: "2026-11-20" }]);
  const [past] = await medications("2026-11-27");
  expect(past).toMatchObject({ state: "past" });
  expect(past).not.toHaveProperty("nextDoseDue");
});

test("only a saved chat's owner can find, resume, update or delete it", async () => {
  const { id: petId, call, token } = await start();
  const other = await token({ email: "b@example.com" });
  const turn = { question: "Her weight?", answer: "4 kg", state: "done" };
  const body = { petId, title: "  Weight  ", turns: [{ ...turn, activity: "Thinking", error: "private" }] };
  const created = await call("/api/chats", { method: "POST", body });
  expect(created.status).toBe(201);
  const summary = (await created.json()) as { id: number };
  expect(summary).toMatchObject({ title: "Weight", revision: 1, petId });
  expect(summary).not.toHaveProperty("turns");
  const path = `/api/chats/${summary.id}`;
  const read = await call(path);
  expect(read.headers.get("cache-control")).toBe("no-store");
  expect(await read.json()).toEqual({ ...summary, turns: [turn] });
  expect(await (await call("/api/chats")).json()).toEqual([summary]);
  expect(await (await call("/api/chats", { jwt: other })).json()).toEqual([]);
  const edit = {
    ...body,
    revision: 1,
    title: "Weight check",
    turns: [turn, { ...turn, state: "stopped" }],
    petId: 999,
  };
  for (const method of ["GET", "PUT", "DELETE"]) {
    expect((await call(path, { method, jwt: other, body: method === "PUT" ? edit : undefined })).status).toBe(404);
  }
  expect((await call(path, { method: "PUT", body: edit })).status).toBe(200);
  expect((await call(path, { method: "PUT", body: { ...edit, title: "Stale" } })).status).toBe(409);
  expect(await (await call(path)).json()).toMatchObject({
    title: "Weight check",
    revision: 2,
    petId,
    turns: edit.turns,
  });
  expect((await call(path, { method: "DELETE" })).status).toBe(204);
  expect((await call(path)).status).toBe(404);
  expect((await call(path, { method: "PUT", body: edit })).status).toBe(404);
});

test("a temporary chat leaves no history, and deleting a pet removes its saved chats", async () => {
  const {
    id: petId,
    call,
    ask,
  } = await start(async function* () {
    yield text("Fine.");
  });
  await (await ask()).text();
  expect(await (await call("/api/chats")).json()).toEqual([]);
  const turn = { question: "Hello", answer: "Fine.", state: "done" };
  const save = (changes: object) =>
    call("/api/chats", { method: "POST", body: { petId, title: "Hello", turns: [turn], ...changes } });
  for (const changes of [
    { title: " " },
    { turns: [] },
    { turns: [{ ...turn, state: "answering" }] },
    { turns: [{ ...turn, answer: " " }] },
  ]) {
    expect((await save(changes)).status).toBe(400);
  }
  expect((await save({})).status).toBe(201);
  expect((await call(`/api/pets/${petId}`, { method: "DELETE" })).status).toBe(204);
  expect(await (await call("/api/chats")).json()).toEqual([]);
  expect((await save({})).status).toBe(404);
});
