import { afterEach, expect, spyOn, test } from "bun:test";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { apiError, explained, openaiFailure, streamError } from "./errors";
import { AiError } from "./provider";

const errors = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => {
  errors.mockClear();
});

/** What is logged when a task fails with this error, as one line. */
function logged(err: unknown): string | undefined {
  errors.mockClear();
  explained(err, "Answering");
  expect(errors.mock.calls.length).toBeLessThanOrEqual(1);
  return errors.mock.calls[0]?.join(" ");
}

const SECRET = "Miso's creatinine is 2.9; key sk-ab***wxyz";
const headers = new Headers();

test("a provider's failure is logged by its kind, never with the API's words", () => {
  const openai = OpenAI.APIError.generate(
    429,
    { error: { type: "insufficient_quota", code: "no_credits", message: SECRET } },
    undefined,
    headers,
  );
  expect(logged(apiError("openai", openai))).toBe("Answering failed: RateLimitError 429 insufficient_quota no_credits");
  const anthropic = Anthropic.APIError.generate(
    400,
    { type: "error", error: { type: "invalid_request_error", message: SECRET } },
    undefined,
    headers,
  );
  const refused = apiError("anthropic", anthropic);
  // The reader does get them: they say what to put right.
  expect(refused.message).toContain(SECRET);
  expect(logged(refused)).toBe("Answering failed: BadRequestError 400 invalid_request_error");

  expect(logged(openaiFailure({ code: "image_parse_error", message: SECRET }))).toBe(
    "Answering failed: error image_parse_error",
  );
  // A broken connection, by what broke it.
  expect(logged(streamError("openai", Object.assign(new TypeError(SECRET), { code: "ECONNRESET" })))).toBe(
    "Answering failed: TypeError ECONNRESET",
  );
  // A code that is really a sentence is left out.
  expect(logged(openaiFailure({ code: SECRET as "server_error", message: SECRET }))).toBe("Answering failed: error");
});

test("a failure the app worked out itself is logged in its own words, a bug by its name alone", () => {
  expect(logged(new AiError("OpenAI gave no answer.", 502))).toBe("Answering failed: OpenAI gave no answer.");
  expect(logged(new TypeError(SECRET))).toBe("Answering failed: TypeError");
  expect(explained(new TypeError(SECRET), "Answering")).toMatchObject({ status: 500, message: "Answering failed" });
  expect(logged(SECRET)).toBe("Answering failed: error");
});

test("a reader who stops it is no failure to log", () => {
  expect(logged(apiError("anthropic", new Anthropic.APIUserAbortError()))).toBeUndefined();
});
