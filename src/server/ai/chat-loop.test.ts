import { afterEach, expect, spyOn, test } from "bun:test";
import { ToolError, type ToolContent } from "../tools/tool";
import { chatLoop, type Ask, type ToolCall, type ToolResult } from "./chat-loop";
import type { ChatPiece, ChatTool } from "./provider";

const errors = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => {
  errors.mockClear();
});

const words = (text: string): ToolContent[] => [{ type: "text", text }];
const tool = (name: string, run: ChatTool["run"] = async () => words(`${name} result`)): ChatTool => ({
  name,
  description: "",
  label: name.replace("_", " "),
  schema: { type: "object" },
  run,
});
let ids = 0;
const call = (name: string, args: unknown = {}): ToolCall => ({ id: `call_${++ids}`, name, args });

/** A round of the script: the text the model writes, and the calls it then makes. */
type Round = { text?: string; calls?: ToolCall[] | "paused" };

/** Runs the loop with a model that follows `script`, whose last entry repeats for good. */
async function run(
  script: Round[],
  tools: ChatTool[] = [],
  signal = new AbortController().signal,
  deadline?: AbortSignal,
) {
  const rounds: { results: ToolResult[]; last: boolean }[] = [];
  const ask: Ask = async function* ({ results, last }) {
    const { text, calls = [] } = script[Math.min(rounds.length, script.length - 1)]!;
    rounds.push({ results, last });
    if (text) yield { type: "text", text };
    return calls;
  };
  const pieces: ChatPiece[] = [];
  let thrown: unknown = null;
  try {
    for await (const piece of chatLoop("openai", { system: "", messages: [], tools, signal }, ask, deadline)) {
      pieces.push(piece);
    }
  } catch (err) {
    thrown = err;
  }
  return { rounds, pieces, thrown };
}

const said = ({ content }: ToolResult) => content.map((part) => (part.type === "text" ? part.text : "")).join("");

test("a round's calls run together, and their results go back in the order they were asked for", async () => {
  // The first can only finish once the second has started.
  const second = Promise.withResolvers<void>();
  const tools = [
    tool("lab_reports", async () => {
      await second.promise;
      return words("labs");
    }),
    tool("visits", async (args) => {
      second.resolve();
      return words(`visits ${JSON.stringify(args)}`);
    }),
  ];
  const calls = [call("lab_reports"), call("visits", { from: "2026-01-01" }), call("visits", {})];
  const { rounds, pieces, thrown } = await run([{ calls }, { text: "All well." }], tools);
  expect(thrown).toBeNull();
  expect(pieces).toEqual([
    { type: "tool", label: "Reading lab reports, visits" },
    { type: "text", text: "All well." },
  ]);
  expect(rounds.map((r) => r.results.map((result) => [result.id, said(result), result.failed]))).toEqual([
    [],
    [
      [calls[0]!.id, "labs", false],
      [calls[1]!.id, 'visits {"from":"2026-01-01"}', false],
      [calls[2]!.id, "visits {}", false],
    ],
  ]);
});

test("a call that goes wrong is told to the model, and the answer goes on", async () => {
  const tools = [
    tool("visits", async () => {
      throw new ToolError("from: Use a valid date");
    }),
    tool("labs", async () => {
      throw new TypeError("Creatinine 2.9 is not iterable");
    }),
  ];
  const { rounds, pieces, thrown } = await run(
    [{ calls: [call("visits"), call("labs"), call("save_pet")] }, { text: "I could not check." }],
    tools,
  );
  expect(thrown).toBeNull();
  // What isn't a tool is never read out to the reader as one.
  expect(pieces[0]).toEqual({ type: "tool", label: "Reading visits, labs" });
  expect(rounds[1]!.results.map((r) => r.failed)).toEqual([true, true, true]);
  expect(rounds[1]!.results.map(said)).toEqual([
    "from: Use a valid date",
    expect.stringContaining("could not be looked up"),
    "There is no such tool.",
  ]);
  // The kind of error is logged, never the medical text in its message.
  expect(errors.mock.calls).toEqual([["labs failed in a chat:", "TypeError"]]);
});

test("the last round is announced, and a model that still won't answer ends in an error", async () => {
  const { rounds, thrown } = await run([{ text: "Hm.", calls: [call("visits")] }], [tool("visits")]);
  expect(rounds.map((r) => r.last)).toEqual([...Array.from({ length: 11 }, () => false), true]);
  expect(thrown).toMatchObject({ status: 502, message: "OpenAI gave no answer. Try again, or ask in another way." });
});

test("a paused reply is asked to go on", async () => {
  const { rounds, pieces, thrown } = await run([{ text: "She ", calls: "paused" }, { text: "is well." }]);
  expect(thrown).toBeNull();
  expect(rounds.map((r) => r.results)).toEqual([[], []]);
  expect(pieces.map((p) => p.type === "text" && p.text)).toEqual(["She ", "is well."]);
});

test("an answer is never silence: nothing written after the last lookup is an error", async () => {
  const silent = { message: expect.stringContaining("gave no answer") };
  expect((await run([{}])).thrown).toMatchObject(silent);
  expect((await run([{ text: " \n" }])).thrown).toMatchObject(silent);
  expect((await run([{ text: "Let me look.", calls: [call("visits")] }, {}], [tool("visits")])).thrown).toMatchObject(
    silent,
  );
});

test("what led up to a lookup is no answer, even when there was no such tool to announce", async () => {
  const { rounds, pieces, thrown } = await run([{ text: "Let me look.", calls: [call("save_pet")] }, {}]);
  expect(rounds).toHaveLength(2);
  expect(pieces).toEqual([{ type: "text", text: "Let me look." }]);
  expect(thrown).toMatchObject({ message: expect.stringContaining("gave no answer") });
});

test("an answer too long to be sent back with the next question is cut off with an error", async () => {
  const { pieces, thrown } = await run([{ text: "a".repeat(90_001) }]);
  expect(pieces).toEqual([]);
  expect(thrown).toMatchObject({ status: 422, message: expect.stringContaining("got too long") });
});

test("what is read for one answer is bounded: calls at a time, text and images", async () => {
  let ran = 0;
  const visits = tool("visits", async () => {
    ran++;
    return words("v");
  });
  const many = await run([{ calls: Array.from({ length: 12 }, () => call("visits")) }, { text: "Well." }], [visits]);
  expect(ran).toBe(10);
  expect(many.rounds[1]!.results.map((r) => r.failed)).toEqual(Array.from({ length: 12 }, (_, i) => i >= 10));

  const size = (n: number) => tool("read", async () => words("a".repeat(n)));
  const text = await run([{ calls: [call("read"), call("read"), call("read")] }, { text: "Well." }], [size(140_000)]);
  // Two fit; the third would not, and is left out whole.
  expect(text.rounds[1]!.results.map((r) => r.failed)).toEqual([false, false, true]);
  expect(said(text.rounds[1]!.results[2]!)).toStartWith("Not shown");

  const scan = tool("scan", async () => [{ type: "image", mime: "image/png", data: "a".repeat(12 * 1024 * 1024) }]);
  const images = await run([{ calls: [call("scan")] }, { calls: [call("scan")] }, { text: "Well." }], [scan]);
  // The room is for the whole question, not for each round.
  expect(images.rounds.map((r) => r.results.map((result) => result.failed))).toEqual([[], [false], [true]]);

  const pages = tool("pages", async () =>
    Array.from({ length: 10 }, () => ({ type: "image", mime: "image/png", data: "a" })),
  );
  const few = await run([{ calls: [call("pages"), call("pages"), call("pages")] }, { text: "Well." }], [pages]);
  expect(few.rounds[1]!.results.map((r) => r.failed)).toEqual([false, false, true]);
});

/** A tool that only ends when it is told to stop. */
const stuck = tool("visits", (_args, signal) => {
  const { promise, reject } = Promise.withResolvers<ToolContent[]>();
  signal.addEventListener("abort", () => reject(signal.reason));
  return promise;
});

test("the deadline ends a running lookup and says so", async () => {
  const deadline = new AbortController();
  const visits = tool("visits", (args, signal) => {
    queueMicrotask(() => deadline.abort());
    return stuck.run(args, signal);
  });
  const { thrown } = await run([{ calls: [call("visits")] }], [visits], undefined, deadline.signal);
  expect(thrown).toMatchObject({ status: 504, message: expect.stringContaining("OpenAI took too long to answer") });
});

test("a reader who goes away ends a running lookup, and nothing more is asked", async () => {
  const gone = new AbortController();
  const visits = tool("visits", (args, signal) => {
    queueMicrotask(() => gone.abort());
    return stuck.run(args, signal);
  });
  const { rounds, thrown } = await run([{ calls: [call("visits")] }], [visits], gone.signal);
  expect(thrown).toBe(gone.signal.reason);
  expect(rounds).toHaveLength(1);
  expect(errors).not.toHaveBeenCalled();
});
