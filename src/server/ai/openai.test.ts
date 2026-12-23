import { expect, test } from "bun:test";
import OpenAI from "openai";
import type { Extraction } from "../../shared/lab-import";
import { openaiAi } from "./openai";
import type { AiError } from "./provider";

const CHOICE = { model: "gpt-6.3-astra", effort: "xhigh" };
const EXTRACTION: Extraction = {
  date: "2026-11-06",
  lab: "IDEXX",
  accession: null,
  source: "reference_lab",
  vet: "Dr. Okafor",
  clinic: null,
  results: [
    { code: "CREA", printedName: "Creatinine", value: "2.9", unit: "mg/dL", rangeLow: "0.6", rangeHigh: "2.4" },
  ],
};
const CATALOG = [
  { code: "CREA", name: "Creatinine" },
  { code: "SDMA", name: "SDMA" },
];
const PDF = { bytes: new TextEncoder().encode("%PDF-1.7 report"), mime: "application/pdf" };

const answer = (text: string, fields: object = {}) => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  status: "completed",
  content: [{ type: "output_text", text, annotations: [] }],
  ...fields,
});
const response = (fields: object = {}) =>
  Response.json({
    id: "resp_1",
    object: "response",
    status: "completed",
    error: null,
    incomplete_details: null,
    output: [{ id: "rs_1", type: "reasoning", summary: [] }, answer(JSON.stringify(EXTRACTION))],
    ...fields,
  });
const apiFailure = (status: number, message: string, fields: object = {}) =>
  Response.json({ error: { message, type: "invalid_request_error", param: null, code: null, ...fields } }, { status });

/** The real SDK client with the network replaced; see anthropic.test.ts. */
function client(reply: () => Response) {
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const sdk = new OpenAI({
    apiKey: "test-key",
    // Fixed, so an OPENAI_BASE_URL in the environment can't redirect the test.
    baseURL: "https://api.openai.com/v1",
    fetch: async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), body: JSON.parse(String(init?.body ?? "null")) });
      return reply();
    },
  });
  return { sdk, requests };
}

/** The reading, or the failure's status and message; always after a single request. */
async function outcome(reply: () => Response): Promise<unknown> {
  const { sdk, requests } = client(reply);
  const result = await openaiAi(sdk, CHOICE)
    .readLab(PDF, CATALOG)
    .catch((err: AiError) => [err.status, err.message]);
  expect(requests).toHaveLength(1);
  return result;
}

test("the request carries the document before the instruction, the catalog, the schema and the settings", async () => {
  const { sdk, requests } = client(response);
  expect(await openaiAi(sdk, CHOICE).readLab(PDF, CATALOG)).toEqual(EXTRACTION);

  expect(requests).toHaveLength(1);
  const [{ url, body }] = requests as [(typeof requests)[number]];
  expect(new URL(url).pathname).toBe("/v1/responses");
  expect(body).toMatchObject({
    model: CHOICE.model,
    reasoning: { effort: CHOICE.effort },
    max_output_tokens: 16000,
    // A medical record: OpenAI isn't to keep it for later retrieval.
    store: false,
    text: { format: { type: "json_schema", strict: true } },
  });
  const { schema } = (body.text as { format: { schema: { required: string[]; additionalProperties: boolean } } })
    .format;
  expect(schema.required).toEqual(["date", "lab", "accession", "source", "vet", "clinic", "results"]);
  expect(schema.additionalProperties).toBe(false);
  expect(body.instructions).toContain("CREA — Creatinine\nSDMA — SDMA");
  expect(body.instructions).toContain("Never supply a range from general knowledge");
  expect(body.input).toEqual([
    {
      role: "user",
      content: [
        {
          type: "input_file",
          filename: "lab-report.pdf",
          file_data: `data:application/pdf;base64,${Buffer.from(PDF.bytes).toString("base64")}`,
          detail: "high",
        },
        { type: "input_text", text: "Transcribe this lab report." },
      ],
    },
  ]);
});

test("a photo is sent as an image of its own type", async () => {
  const { sdk, requests } = client(response);
  await openaiAi(sdk, CHOICE).readLab({ bytes: new Uint8Array([0xff, 0xd8, 0xff]), mime: "image/jpeg" }, CATALOG);
  const [{ content }] = requests[0]!.body.input as [{ content: unknown[] }];
  expect(content[0]).toEqual({ type: "input_image", image_url: "data:image/jpeg;base64,/9j/", detail: "auto" });
});

test("a comment before the answer is not taken for part of it", async () => {
  const output = [answer("Reading the panel now.", { phase: "commentary" }), answer(JSON.stringify(EXTRACTION))];
  expect(await outcome(() => response({ output }))).toEqual(EXTRACTION);
});

test("a refusal and a cut-off reply are told apart from an unusable one", async () => {
  const declined = [422, "OpenAI declined to read this document. Enter the results by hand."];
  const refusal = [answer("", { content: [{ type: "refusal", refusal: "I can't help with that." }] })];
  expect(await outcome(() => response({ output: refusal }))).toEqual(declined);
  const cut = (reason: string) => () =>
    response({ status: "incomplete", incomplete_details: { reason }, output: [answer('{"date":"2026-11-06","re')] });
  expect(await outcome(cut("content_filter"))).toEqual(declined);
  expect(await outcome(cut("max_output_tokens"))).toEqual([
    422,
    "The reading was cut off before it was finished. Choose a lower effort in Settings, or enter the results by hand.",
  ]);

  const unusable = [502, "OpenAI's reading of this document couldn't be used. Try again or enter it by hand."];
  expect(await outcome(() => response({ output: [answer("not json")] }))).toEqual(unusable);
  expect(await outcome(() => response({ output: [answer('{"date":null,"results":[{}]}')] }))).toEqual(unusable);
  expect(await outcome(() => response({ output: [] }))).toEqual(unusable);
  // Stopped for any other reason: not used, even though this one happens to parse.
  expect(await outcome(() => response({ status: "cancelled" }))).toEqual(unusable);
});

test("a response OpenAI accepted and then failed says why", async () => {
  const failed = (code: string, message: string) => () =>
    response({ status: "failed", error: { code, message }, output: [] });
  expect(await outcome(failed("server_error", "oops"))).toEqual([
    502,
    "OpenAI couldn't be reached or failed. Try again later.",
  ]);
  expect(await outcome(failed("rate_limit_exceeded", "slow"))).toEqual([503, "OpenAI is busy. Try again in a minute."]);
  expect(await outcome(failed("image_parse_error", "The image is damaged."))).toEqual([
    422,
    "OpenAI couldn't process this request: The image is damaged.",
  ]);
});

test("API errors become messages that name OpenAI, and a failed request is not retried", async () => {
  // The API repeats part of a wrong key in its message, so its words are left out.
  expect(await outcome(() => apiFailure(401, "Incorrect API key provided: sk-ab***wxyz"))).toEqual([
    502,
    "OpenAI refused the API key. Check the key in Settings.",
  ]);
  expect(await outcome(() => apiFailure(403, "Country, region, or territory not supported"))).toEqual([
    502,
    "OpenAI doesn't allow this: Country, region, or territory not supported. Check the key and the model in Settings.",
  ]);
  expect(await outcome(() => apiFailure(404, "No such model", { code: "model_not_found" }))).toEqual([
    502,
    "OpenAI doesn't offer this model to your account. Check the model in Settings.",
  ]);
  expect(await outcome(() => apiFailure(400, "Unsupported value: 'none'.", { param: "reasoning.effort" }))).toEqual([
    400,
    "OpenAI couldn't process this request: Unsupported value: 'none'. Check the model and effort in Settings.",
  ]);
  // The API ends some messages with a line break.
  expect(await outcome(() => apiFailure(400, "Could not parse image: Not enough bytes\n"))).toEqual([
    400,
    "OpenAI couldn't process this request: Could not parse image: Not enough bytes.",
  ]);
  expect(await outcome(() => apiFailure(413, "too big"))).toEqual([
    413,
    "This is too large for OpenAI to read. Try a smaller copy.",
  ]);
  const busy = [503, "OpenAI is busy. Try again in a minute."];
  expect(await outcome(() => apiFailure(429, "Rate limit reached", { type: "rate_limit_error" }))).toEqual(busy);
  expect(await outcome(() => apiFailure(503, "Overloaded"))).toEqual(busy);
  // Also a 429, but waiting doesn't help.
  expect(await outcome(() => apiFailure(429, "No credits left.", { type: "insufficient_quota" }))).toEqual([
    502,
    "OpenAI says this account can't pay for the request: No credits left.",
  ]);
  const down = [502, "OpenAI couldn't be reached or failed. Try again later."];
  expect(await outcome(() => new Response("<html>bad gateway", { status: 500 }))).toEqual(down);
  expect(
    await outcome(() => {
      throw new TypeError("fetch failed");
    }),
  ).toEqual(down);
});

test("the deadline and a browser that went away both end the reading", async () => {
  let attempts = 0;
  const sdk = new OpenAI({
    apiKey: "test-key",
    baseURL: "https://api.openai.com/v1",
    // Answers only when the SDK aborts the request: here, when its deadline passes.
    fetch: (_url: string | URL | Request, init?: RequestInit) => {
      attempts++;
      return new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
      );
    },
  });
  await expect(openaiAi(sdk, CHOICE, 20).readLab(PDF, CATALOG)).rejects.toMatchObject({
    status: 504,
    message: "OpenAI took too long to answer. Try again, or choose a lower effort in Settings.",
  });
  expect(attempts).toBe(1);
  await expect(openaiAi(sdk, CHOICE).readLab(PDF, CATALOG, AbortSignal.abort())).rejects.toMatchObject({ status: 499 });
  expect(attempts).toBe(1);
});

test("only models that can chat at a chosen effort are listed, newest first", async () => {
  // From the real list, except the fine-tuned ones.
  const ids = [
    "gpt-5.5-pro",
    "gpt-5.3-codex",
    "gpt-6.3-astra-healthcare",
    "chat-latest",
    "ft:o4-mini:household::abc",
    "gpt-6.3-astra",
  ];
  const others = [
    "gpt-4.1-mini",
    "gpt-4o-2024-11-20",
    "ft:gpt-4.1:household::abc",
    "gpt-5-search-api",
    "gpt-live-1.2",
    "gpt-realtime-2.1",
    "gpt-audio-1.5",
    "gpt-image-2.5-flare",
    "gpt-transcribe",
    "gpt-4o-mini-tts",
    "tts-1-hd",
    "whisper-1",
    "text-embedding-3-large",
    "omni-moderation-latest",
  ];
  const { sdk, requests } = client(() =>
    Response.json({
      object: "list",
      data: [...ids, ...others].map((id, i) => ({ id, object: "model", owned_by: "openai", created: i })),
    }),
  );
  expect(await openaiAi(sdk, CHOICE).listModels()).toEqual(ids.toReversed());
  expect(new URL(requests[0]!.url).pathname).toBe("/v1/models");
});
