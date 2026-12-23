import { expect, test } from "bun:test";
import OpenAI from "openai";
import type { ToolContent } from "../tools/tool";
import { openaiChat } from "./openai-chat";
import type { ChatPiece, ChatTool } from "./provider";

const CHOICE = { model: "gpt-6.3-astra", effort: "high" };

type Item = { type: string; [field: string]: unknown };
type Event = { type: string; [field: string]: unknown };
const sse = (events: Event[]) =>
  new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  });

/** The events of a response with these items, each message's text arriving in two pieces. */
function events(output: Item[], end: object | null = {}): Event[] {
  const list: Event[] = [{ type: "response.created", response: { id: "resp_1", status: "in_progress", output: [] } }];
  for (const [output_index, item] of output.entries()) {
    list.push({ type: "response.output_item.added", output_index, item: { ...item, content: [] } });
    for (const part of (item.content ?? []) as { text?: string }[]) {
      const half = Math.ceil((part.text ?? "").length / 2);
      for (const delta of [part.text?.slice(0, half), part.text?.slice(half)]) {
        if (delta) list.push({ type: "response.output_text.delta", output_index, content_index: 0, delta });
      }
    }
    list.push({ type: "response.output_item.done", output_index, item });
  }
  if (end) {
    const response = { id: "resp_1", status: "completed", error: null, incomplete_details: null, output, ...end };
    list.push({ type: `response.${response.status}`, response });
  }
  return list;
}
const reply = (output: Item[], end?: object | null) => sse(events(output, end));

const says = (text: string, phase: string | null = "final_answer"): Item => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  status: "completed",
  phase,
  content: [{ type: "output_text", text, annotations: [] }],
});
const calls = (call_id: string, name: string, args = "{}"): Item => ({
  id: `fc_${call_id}`,
  type: "function_call",
  status: "completed",
  call_id,
  name,
  arguments: args,
});
const reasoning: Item = { id: "rs_1", type: "reasoning", summary: [], encrypted_content: "sealed" };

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

type Body = { input: Item[]; [field: string]: unknown };

/** Asks with the real SDK and the network replaced: each request gets the next reply, the last one for good. */
async function ask(replies: (() => Response)[]) {
  const requests: { url: string; body: Body }[] = [];
  const sdk = new OpenAI({
    apiKey: "test-key",
    baseURL: "https://api.openai.com/v1",
    logLevel: "off",
    fetch: async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), body: JSON.parse(init?.body as string) as Body });
      return replies[Math.min(requests.length, replies.length) - 1]!();
    },
  });
  const pieces: ChatPiece[] = [];
  let thrown: unknown = null;
  const chat = openaiChat(
    sdk,
    CHOICE,
  )({
    system: "Be careful.",
    messages: [
      { role: "user", text: "How is she?" },
      { role: "assistant", text: "Well." },
      { role: "user", text: "And her kidneys?" },
    ],
    tools: TOOLS,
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
  const { requests, pieces, thrown } = await ask([() => reply([reasoning, says("Steady.")])]);
  expect(thrown).toBeNull();
  expect(pieces).toEqual([
    { type: "text", text: "Stea" },
    { type: "text", text: "dy." },
  ]);
  expect(requests).toHaveLength(1);
  expect(new URL(requests[0]!.url).pathname).toBe("/v1/responses");
  expect(requests[0]!.body).toEqual({
    model: CHOICE.model,
    instructions: "Be careful.",
    input: [
      { role: "user", content: "How is she?" },
      { role: "assistant", content: "Well." },
      { role: "user", content: "And her kidneys?" },
    ] as unknown as Item[],
    tools: TOOLS.map(({ name, description, schema }) => ({
      type: "function",
      name,
      description,
      parameters: schema,
      strict: false,
    })),
    reasoning: { effort: "high" },
    max_output_tokens: 32_000,
    // Medical records: OpenAI isn't to keep them.
    store: false,
    include: ["reasoning.encrypted_content"],
    stream: true,
  });
});

test("every item goes back unchanged, followed by the result of each lookup", async () => {
  const output = [
    reasoning,
    calls("call_1", "list_lab_reports", '{"from":"2026-01-01"}'),
    calls("call_2", "read_document"),
    calls("call_3", "list_lab_reports", '{"from":'),
    calls("call_4", "save_pet"),
  ];
  const { requests, pieces, written, thrown } = await ask([() => reply(output), () => reply([says("Up.")])]);
  expect(thrown).toBeNull();
  expect(pieces[0]).toEqual({ type: "tool", label: "Reading lab reports, a document" });
  expect(written).toBe("Up.");
  const [first, second] = requests.map((r) => r.body.input) as [Item[], Item[]];
  expect(second.slice(0, 3)).toEqual(first);
  expect(second.slice(3, 8)).toEqual(output);
  const result = (call_id: string, parts: object[]) => ({ type: "function_call_output", call_id, output: parts });
  expect(second.slice(8)).toEqual([
    result("call_1", [{ type: "input_text", text: 'labs {"from":"2026-01-01"}' }]),
    result("call_2", [
      { type: "input_text", text: "Page 1" },
      { type: "input_image", image_url: "data:image/png;base64,iVBO", detail: "auto" },
    ]),
    // Arguments that aren't JSON reach the tool as text, for its own check to refuse.
    result("call_3", [{ type: "input_text", text: 'labs "{\\"from\\":"' }]),
    result("call_4", [
      { type: "input_text", text: "This failed:" },
      { type: "input_text", text: "There is no such tool." },
    ]),
  ]);
});

test("a comment between lookups is not shown as part of the answer, but goes back", async () => {
  const comment = says("I'll check the labs first.", "commentary");
  const { requests, written } = await ask([
    () => reply([comment, calls("call_1", "list_lab_reports")]),
    // Older models don't say what a message is: then it is the answer.
    () => reply([says("Up.", null)]),
  ]);
  expect(written).toBe("Up.");
  expect(requests[1]!.body.input).toContainEqual(comment);
  // Nor does a comment alone count as an answer.
  expect((await ask([() => reply([comment])])).thrown).toMatchObject({
    message: expect.stringContaining("OpenAI gave no answer"),
  });
});

test("the last round asks for an answer, with the tools declared but not to be used", async () => {
  const { requests, thrown } = await ask([() => reply([calls("call_1", "list_lab_reports")])]);
  expect(thrown).toMatchObject({ status: 502, message: expect.stringContaining("OpenAI gave no answer") });
  expect(requests).toHaveLength(12);
  expect(requests.slice(0, -1).every((r) => r.body.tool_choice === undefined)).toBe(true);
  const { body } = requests.at(-1)!;
  expect(body.tool_choice).toBe("none");
  expect(body.tools).toHaveLength(2);
  expect(body.input.at(-1)).toMatchObject({ role: "developer", content: expect.stringContaining("Answer now") });
});

test("each way of stopping short is told apart", async () => {
  const stopped = async (end: object | null, output = [says("Her")]) => {
    const { requests, thrown } = await ask([() => reply(output, end)]);
    expect(requests).toHaveLength(1);
    return thrown;
  };
  const declined = { status: 422, message: expect.stringContaining("OpenAI declined to answer") };
  const cut = (reason: string) => ({ status: "incomplete", incomplete_details: { reason } });
  expect(await stopped(cut("content_filter"))).toMatchObject(declined);
  const refusal = { ...says(""), content: [{ type: "refusal", refusal: "I can't help with that." }] };
  expect(await stopped({}, [refusal])).toMatchObject(declined);
  expect(await stopped(cut("max_output_tokens"))).toMatchObject({ message: expect.stringContaining("got too long") });
  expect(await stopped({ status: "failed", error: { code: "server_error", message: "oops" } })).toMatchObject({
    message: "OpenAI couldn't be reached or failed. Try again later.",
  });
  // The stream ends without the event that says the response is whole.
  expect(await stopped(null)).toMatchObject({
    status: 502,
    message: "The connection to OpenAI was lost before the answer was finished. Try again.",
  });
});

test("errors before and in the middle of an answer become messages for the reader", async () => {
  // The header keeps the SDK from trying again after a wait.
  const refused = (status: number, error: object) => () =>
    Response.json({ error }, { status, headers: { "x-should-retry": "false" } });
  // OpenAI repeats part of a wrong key in its message, so its words are left out.
  expect((await ask([refused(401, { message: "Incorrect API key provided: sk-ab***wxyz" })])).thrown).toMatchObject({
    status: 502,
    message: "OpenAI refused the API key. Check the key in Settings.",
  });
  const error = { type: "error", code: "rate_limit_exceeded", message: "Rate limit reached", param: null };
  const midway = await ask([() => sse([...events([says("Her kidneys")], null), error])]);
  expect(midway.written).toBe("Her kidneys");
  expect(midway.thrown).toMatchObject({ status: 503, message: "OpenAI is busy. Try again in a minute." });
});

test("the reader going away and the deadline both end the request to the API", async () => {
  let aborted = 0;
  const sdk = new OpenAI({
    apiKey: "test-key",
    baseURL: "https://api.openai.com/v1",
    logLevel: "off",
    // The reply begins and then never goes on.
    fetch: async (_url: string | URL | Request, init?: RequestInit) => {
      const body = new ReadableStream({
        start(controller) {
          const begun = events([says("Her kidneys")], null).slice(0, 3);
          for (const e of begun) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`));
          init!.signal!.addEventListener("abort", () => {
            aborted++;
            controller.error(new DOMException("aborted", "AbortError"));
          });
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    },
  });
  const question = { system: "", messages: [{ role: "user" as const, text: "Hi" }], tools: [] };
  const gone = new AbortController();
  const left = openaiChat(sdk, CHOICE)({ ...question, signal: gone.signal });
  expect((await left.next()).value).toEqual({ type: "text", text: "Her ki" });
  gone.abort();
  await expect(left.next()).rejects.toBeInstanceOf(Error);
  expect(aborted).toBe(1);

  const slow = openaiChat(sdk, CHOICE, 20)({ ...question, signal: new AbortController().signal });
  await slow.next();
  await expect(slow.next()).rejects.toMatchObject({ status: 504 });
  expect(aborted).toBe(2);
});
