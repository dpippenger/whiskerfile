import { afterEach, expect, test } from "bun:test";
import type { ChatInput } from "../../shared/chat";
import { ApiError } from "./api";
import { streamChat } from "./chat-stream";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const INPUT: ChatInput = {
  messages: [{ role: "user", text: "How is Miso?" }],
  today: "2026-11-26",
  weightUnit: "kg",
  temperatureUnit: "c",
};

const encode = (text: string) => new TextEncoder().encode(text);
const line = (event: object) => `${JSON.stringify(event)}\n`;
const DONE = line({ type: "done" });

/** A reply whose body arrives in exactly these chunks. */
const reply = (chunks: Uint8Array[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
  );

/** Asks with fetch answering `answer`; resolves to the events and what was thrown, if anything. */
async function ask(answer: () => Response | Promise<Response>, signal = new AbortController().signal) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer();
  }) as unknown as typeof fetch;
  const events: object[] = [];
  let thrown: unknown = null;
  try {
    for await (const event of streamChat(3, INPUT, signal)) events.push(event);
  } catch (error) {
    thrown = error;
  }
  return { calls, events, thrown };
}

test("the conversation is posted to the pet's chat, and the answer comes back piece by piece", async () => {
  const { calls, events, thrown } = await ask(() =>
    reply([
      encode(line({ type: "tool", label: "Reading weights" }) + line({ type: "text", text: "Steady" })),
      encode(line({ type: "text", text: " at 4.5 kg." }) + DONE),
    ]),
  );
  expect(thrown).toBeNull();
  expect(events).toEqual([
    { type: "tool", label: "Reading weights" },
    { type: "text", text: "Steady" },
    { type: "text", text: " at 4.5 kg." },
  ]);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe("/api/pets/3/chat");
  expect(calls[0]!.init.method).toBe("POST");
  expect(JSON.parse(calls[0]!.init.body as string)).toEqual(INPUT);
});

test("lines and characters cut anywhere between chunks are put back together", async () => {
  const text = "Température 38,5 °C 🐈 – 猫";
  const bytes = encode(line({ type: "text", text }) + DONE);
  // One byte at a time cuts every line and every multi-byte character.
  const { events, thrown } = await ask(() => reply([...bytes].map((byte) => Uint8Array.of(byte))));
  expect(thrown).toBeNull();
  expect(events).toEqual([{ type: "text", text }]);
});

test("heartbeats are skipped, and the last line needs no newline", async () => {
  const { events, thrown } = await ask(() =>
    reply([encode("\n"), encode(`\n\n${line({ type: "text", text: "Well." })}\n`), encode(DONE.trimEnd())]),
  );
  expect(thrown).toBeNull();
  expect(events).toEqual([{ type: "text", text: "Well." }]);
});

test("an answer that ends without done, or part way through a line, is not taken for a whole one", async () => {
  for (const end of ["", "\n", '{"type":"te']) {
    const { events, thrown } = await ask(() => reply([encode(line({ type: "text", text: "Her kidneys" }) + end)]));
    expect(events).toEqual([{ type: "text", text: "Her kidneys" }]);
    expect(thrown).toMatchObject({ message: expect.stringContaining("connection was lost") });
  }
});

test("an error event ends the answer with the server's message", async () => {
  const { events, thrown } = await ask(() =>
    reply([encode(line({ type: "text", text: "Her" }) + line({ type: "error", message: "The answer was too long" }))]),
  );
  expect(events).toEqual([{ type: "text", text: "Her" }]);
  expect(thrown).toMatchObject({ message: "The answer was too long" });
});

test("a refusal before the answer keeps the server's message and status", async () => {
  const { thrown } = await ask(() => Response.json({ error: "Add an API key in Settings" }, { status: 501 }));
  expect(thrown).toBeInstanceOf(ApiError);
  expect(thrown).toMatchObject({ message: "Add an API key in Settings", status: 501 });
});

test("no connection, and a page in place of the stream, are told in plain words", async () => {
  const offline = await ask(() => Promise.reject(new TypeError("Failed to fetch")));
  expect(offline.thrown).toMatchObject({ message: expect.stringContaining("connection was lost") });
  const page = await ask(() => new Response("<html>\nSign in</html>"));
  expect(page.thrown).toMatchObject({ message: expect.stringContaining("connection was lost") });
});

test("stopping passes the signal on to the request and throws its reason, not a lost connection", async () => {
  const controller = new AbortController();
  const { calls, thrown } = await ask(() => {
    controller.abort();
    throw controller.signal.reason;
  }, controller.signal);
  expect(calls[0]!.init.signal).toBe(controller.signal);
  expect(thrown).toBe(controller.signal.reason);
});

test("the connection is closed when the answer is done, even if the server leaves it open", async () => {
  let cancelled = false;
  const { thrown } = await ask(
    () =>
      new Response(
        new ReadableStream({
          start: (controller) => controller.enqueue(encode(DONE)),
          cancel: () => {
            cancelled = true;
          },
        }),
      ),
  );
  expect(thrown).toBeNull();
  expect(cancelled).toBe(true);
});
