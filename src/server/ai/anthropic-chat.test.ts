import Anthropic from "@anthropic-ai/sdk";
import { expect, test } from "bun:test";
import type { ToolContent } from "../tools/tool";
import { anthropicChat } from "./anthropic-chat";
import type { ChatPiece, ChatTool } from "./provider";

const CHOICE = { model: "claude-opus-5-6", effort: "high" };

type Block = { type: string; [field: string]: unknown };
const sse = (events: { type: string; [field: string]: unknown }[]) =>
  new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  });

/** The events of a message with these blocks, text arriving in two pieces and arguments as JSON. */
function events(blocks: Block[], stop: string | null) {
  const list: { type: string; [field: string]: unknown }[] = [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: CHOICE.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    },
  ];
  for (const [index, block] of blocks.entries()) {
    const start = {
      ...block,
      ...(block.type === "text" && { text: "" }),
      ...(block.type === "tool_use" && { input: {} }),
    };
    list.push({ type: "content_block_start", index, content_block: start });
    const delta = (value: object) => list.push({ type: "content_block_delta", index, delta: value });
    if (block.type === "text") {
      const text = block.text as string;
      const half = Math.ceil(text.length / 2);
      delta({ type: "text_delta", text: text.slice(0, half) });
      delta({ type: "text_delta", text: text.slice(half) });
    }
    if (block.type === "tool_use") delta({ type: "input_json_delta", partial_json: JSON.stringify(block.input) });
    list.push({ type: "content_block_stop", index });
  }
  if (stop) {
    list.push({
      type: "message_delta",
      delta: { stop_reason: stop, stop_sequence: null },
      usage: { output_tokens: 20 },
    });
    list.push({ type: "message_stop" });
  }
  return list;
}
const reply = (blocks: Block[], stop: string | null = "end_turn") => sse(events(blocks, stop));

const text = (value: string): Block => ({ type: "text", text: value });
const use = (id: string, name: string, input: object = {}): Block => ({ type: "tool_use", id, name, input });
const thinking = (signature: string): Block => ({ type: "thinking", thinking: "", signature });

const TOOLS: ChatTool[] = [
  {
    name: "list_lab_reports",
    description: "A pet's lab reports",
    label: "lab reports",
    schema: { type: "object", properties: { from: { type: "string" } } },
    run: async (args) => [{ type: "text", text: `labs ${JSON.stringify(args)}` }],
  },
  {
    name: "read_document",
    description: "A document",
    label: "a document",
    schema: { type: "object" },
    run: async (): Promise<ToolContent[]> => [
      { type: "text", text: "Page 1" },
      { type: "image", mime: "image/png", data: "iVBO" },
    ],
  },
];

type Body = { messages: { role: string; content: unknown }[]; [field: string]: unknown };

/** Asks with the real SDK and the network replaced: each request gets the next reply, the last one for good. */
async function ask(replies: (() => Response)[], tools = TOOLS) {
  const requests: { headers: Headers; body: Body }[] = [];
  const sdk = new Anthropic({
    apiKey: "test-key",
    baseURL: "https://api.anthropic.com",
    logLevel: "off",
    fetch: async (_url: string | URL | Request, init?: RequestInit) => {
      requests.push({ headers: new Headers(init?.headers), body: JSON.parse(init?.body as string) as Body });
      return replies[Math.min(requests.length, replies.length) - 1]!();
    },
  });
  const pieces: ChatPiece[] = [];
  let thrown: unknown = null;
  const chat = anthropicChat(
    sdk,
    CHOICE,
  )({
    system: "Be careful.",
    messages: [
      { role: "user", text: "How is she?" },
      { role: "assistant", text: "Well." },
      { role: "user", text: "And her kidneys?" },
    ],
    tools,
    signal: new AbortController().signal,
  });
  try {
    for await (const piece of chat) pieces.push(piece);
  } catch (err) {
    thrown = err;
  }
  const written = pieces.map((p) => (p.type === "text" ? p.text : "")).join("");
  return { requests, pieces, written, thrown };
}

test("a question goes out with the rules, the conversation, the tools and the household's choices", async () => {
  const { requests, pieces, thrown } = await ask([() => reply([thinking("s"), text("Steady.")])]);
  expect(thrown).toBeNull();
  expect(pieces).toEqual([
    { type: "text", text: "Stea" },
    { type: "text", text: "dy." },
  ]);
  expect(requests).toHaveLength(1);
  const [{ headers, body }] = requests as [(typeof requests)[number]];
  expect(headers.get("anthropic-beta")).toBe("server-side-fallback-2026-07-01");
  expect(body).toEqual({
    model: CHOICE.model,
    max_tokens: 32_000,
    output_config: { effort: "high" },
    fallbacks: "default",
    cache_control: { type: "ephemeral" },
    system: "Be careful.",
    tools: TOOLS.map(({ name, description, schema }) => ({ name, description, input_schema: schema })),
    messages: [
      { role: "user", content: "How is she?" },
      { role: "assistant", content: "Well." },
      { role: "user", content: "And her kidneys?" },
    ],
    stream: true,
  });
});

test("lookups are answered in one message, after the reply that asked for them, unchanged", async () => {
  const asked = [
    thinking("signed"),
    use("toolu_1", "list_lab_reports", { from: "2026-01-01" }),
    use("toolu_2", "read_document"),
    use("toolu_3", "save_pet"),
  ];
  const { requests, pieces, written, thrown } = await ask([() => reply(asked, "tool_use"), () => reply([text("Up.")])]);
  expect(thrown).toBeNull();
  expect(pieces[0]).toEqual({ type: "tool", label: "Reading lab reports, a document" });
  expect(written).toBe("Up.");
  const [first, second] = requests.map((r) => r.body) as [Body, Body];
  // Only added to, so the cache and the signed thinking stay good.
  expect(second.messages.slice(0, 3)).toEqual(first.messages);
  expect(second.tools).toEqual(first.tools);
  expect(second.messages.slice(3)).toEqual([
    { role: "assistant", content: asked },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "toolu_1",
          is_error: false,
          content: [{ type: "text", text: 'labs {"from":"2026-01-01"}' }],
        },
        {
          type: "tool_result",
          tool_use_id: "toolu_2",
          is_error: false,
          content: [
            { type: "text", text: "Page 1" },
            { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBO" } },
          ],
        },
        {
          type: "tool_result",
          tool_use_id: "toolu_3",
          is_error: true,
          content: [{ type: "text", text: "There is no such tool." }],
        },
      ],
    },
  ]);
});

test("the last round asks for an answer, with the tools declared but not to be used", async () => {
  const { requests, thrown } = await ask([() => reply([use("toolu_1", "list_lab_reports")], "tool_use")]);
  expect(thrown).toMatchObject({ status: 502, message: expect.stringContaining("Anthropic gave no answer") });
  expect(requests).toHaveLength(12);
  expect(requests.slice(0, -1).every((r) => r.body.tool_choice === undefined)).toBe(true);
  const { body } = requests.at(-1)!;
  expect(body.tool_choice).toEqual({ type: "none" });
  expect(body.tools).toHaveLength(2);
  expect((body.messages.at(-1)!.content as Block[]).at(-1)).toMatchObject({
    type: "text",
    text: expect.stringContaining("Answer now"),
  });
});

test("of a model that declined part way, only the text goes back, and none of its lookups run", async () => {
  const takeover = {
    type: "fallback",
    from: { model: CHOICE.model },
    to: { model: "claude-opus-4-8" },
    trigger: { type: "refusal" },
  };
  const { requests, pieces, thrown } = await ask([
    () =>
      reply(
        [
          thinking("old"),
          text("Let me look."),
          use("toolu_old", "read_document"),
          takeover,
          thinking("new"),
          use("toolu_new", "list_lab_reports"),
        ],
        "tool_use",
      ),
    () => reply([text("Up.")]),
  ]);
  expect(thrown).toBeNull();
  expect(pieces).toContainEqual({ type: "tool", label: "Reading lab reports" });
  const [replayed, results] = requests[1]!.body.messages.slice(3).map((m) => m.content as Block[]);
  expect(replayed).toEqual([text("Let me look."), takeover, thinking("new"), use("toolu_new", "list_lab_reports")]);
  expect(results!.map((b) => b.tool_use_id)).toEqual(["toolu_new"]);
});

test("a paused reply is sent back to be gone on with", async () => {
  const { requests, written } = await ask([() => reply([text("She ")], "pause_turn"), () => reply([text("is well.")])]);
  expect(written).toBe("She is well.");
  expect(requests[1]!.body.messages.slice(3)).toEqual([{ role: "assistant", content: [text("She ")] }]);
});

test("each way of stopping short is told apart", async () => {
  const stopped = async (stop: string | null, blocks: Block[] = [text("Her")]) => {
    const { requests, thrown } = await ask([() => reply(blocks, stop)]);
    expect(requests).toHaveLength(1);
    return thrown;
  };
  expect(await stopped("refusal")).toMatchObject({ message: expect.stringContaining("Anthropic declined to answer") });
  expect(await stopped("max_tokens")).toMatchObject({ message: expect.stringContaining("got too long") });
  // A call cut short must not run, even when it can be read.
  expect(await stopped("max_tokens", [use("toolu_1", "read_document")])).toMatchObject({ status: 422 });
  expect(await stopped("model_context_window_exceeded")).toMatchObject({
    message: expect.stringContaining("Start a new chat"),
  });
  expect(await stopped(null)).toMatchObject({ message: expect.stringContaining("connection to Anthropic was lost") });
});

/** The API's reply to a request it refuses; the header keeps the SDK from trying again after a wait. */
const refused = (status: number, type: string, message: string) => () =>
  Response.json({ type: "error", error: { type, message } }, { status, headers: { "x-should-retry": "false" } });

test("errors before and in the middle of an answer become messages for the reader", async () => {
  const thrown = async (answer: () => Response) => (await ask([answer])).thrown;
  expect(await thrown(refused(401, "authentication_error", "invalid x-api-key"))).toMatchObject({
    status: 502,
    message: "Anthropic refused the API key. Check the key in Settings.",
  });
  const busy = { status: 503, message: "Anthropic is busy. Try again in a minute." };
  expect(await thrown(refused(529, "overloaded_error", "Overloaded"))).toMatchObject(busy);

  const begun = events([text("Her kidneys")], null);
  const overloaded = { type: "error", error: { type: "overloaded_error", message: "Overloaded" } };
  const midway = await ask([() => sse([...begun, overloaded])]);
  expect(midway.written).toBe("Her kidneys");
  expect(midway.thrown).toMatchObject(busy);

  // The connection itself breaks.
  const broken = () => {
    const body = new ReadableStream({
      pull(controller) {
        controller.error(new TypeError("socket closed"));
      },
    });
    return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
  };
  expect(await thrown(broken)).toMatchObject({
    status: 502,
    message: "Anthropic couldn't be reached or failed. Try again later.",
  });
});

/** An API whose reply begins and then never goes on; `aborted` says whether the request was given up. */
function hanging() {
  const state = { aborted: false };
  const sdk = new Anthropic({
    apiKey: "test-key",
    baseURL: "https://api.anthropic.com",
    logLevel: "off",
    fetch: async (_url: string | URL | Request, init?: RequestInit) => {
      const body = new ReadableStream({
        start(controller) {
          const begun = events([text("Her kidneys")], null).slice(0, 3);
          for (const e of begun)
            controller.enqueue(new TextEncoder().encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
          init!.signal!.addEventListener("abort", () => {
            state.aborted = true;
            controller.error(new DOMException("aborted", "AbortError"));
          });
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    },
  });
  return { sdk, state };
}

test("the reader going away and the deadline both end the request to the API", async () => {
  const question = { system: "", messages: [{ role: "user" as const, text: "Hi" }], tools: [] };
  const gone = new AbortController();
  const first = hanging();
  const left = anthropicChat(first.sdk, CHOICE)({ ...question, signal: gone.signal });
  expect((await left.next()).value).toEqual({ type: "text", text: "Her ki" });
  gone.abort();
  await expect(left.next()).rejects.toBeInstanceOf(Error);
  expect(first.state.aborted).toBe(true);

  const second = hanging();
  const slow = anthropicChat(second.sdk, CHOICE, 20)({ ...question, signal: new AbortController().signal });
  await slow.next();
  await expect(slow.next()).rejects.toMatchObject({ status: 504 });
  expect(second.state.aborted).toBe(true);
});
