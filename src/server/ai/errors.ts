import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { PROVIDER_LABEL, type AiProvider } from "../../shared/ai";
import { error } from "../http";
import { AiError } from "./provider";

// Both SDKs come from the same generator, so their error classes match by name.
const SDK = { anthropic: Anthropic, openai: OpenAI };

/** The API's own words for an error, as a sentence. Anthropic's SDK keeps the whole body, OpenAI's the `error` inside it. */
function apiMessage(body: unknown): string {
  const outer = body as { message?: unknown; error?: { message?: unknown } } | undefined;
  const message = outer?.error?.message ?? outer?.message;
  return typeof message === "string" && message ? message.trim().replace(/\.?$/, ".") : "no reason given.";
}

/**
 * The message and status for an error from a provider's SDK; anything else is
 * rethrown as the bug it is. A refused key gets no words from the API, since
 * OpenAI repeats part of the key in them.
 */
export function apiError(provider: AiProvider, err: unknown): AiError {
  const name = PROVIDER_LABEL[provider];
  const { APIError, APIUserAbortError, APIConnectionTimeoutError } = SDK[provider];
  if (err instanceof APIUserAbortError) return new AiError("The request was stopped.", 499);
  if (err instanceof APIConnectionTimeoutError) {
    return new AiError(`${name} took too long to answer. Try again, or choose a lower effort in Settings.`, 504);
  }
  if (!(err instanceof APIError)) throw err;

  const said = apiMessage(err.error);
  // OpenAI answers 429 for an empty account too, where waiting a minute doesn't help.
  if (err.status === 402 || err.type === "billing_error" || err.type === "insufficient_quota") {
    return new AiError(`${name} says this account can't pay for the request: ${said}`, 502);
  }
  switch (err.status) {
    case 400:
    case 422: {
      // Password-protected and unreadable files land here too; the API says which. The wording
      // only decides whether to add where the model and effort are set.
      const setting = /model|effort|reasoning|fallback/i.test(`${"param" in err ? err.param : ""} ${said}`);
      const hint = setting ? " Check the model and effort in Settings." : "";
      return new AiError(`${name} couldn't process this request: ${said}${hint}`, 400);
    }
    case 401:
      return new AiError(`${name} refused the API key. Check the key in Settings.`, 502);
    case 403:
      return new AiError(`${name} doesn't allow this: ${said} Check the key and the model in Settings.`, 502);
    case 404:
      return new AiError(`${name} doesn't offer this model to your account. Check the model in Settings.`, 502);
    case 413:
      return new AiError(`This is too large for ${name} to read. Try a smaller copy.`, 413);
    case 429:
    case 503:
    case 529:
      return new AiError(`${name} is busy. Try again in a minute.`, 503);
    default:
      return new AiError(`${name} couldn't be reached or failed. Try again later.`, 502);
  }
}

/**
 * The reply when `task` ("Reading the document") failed: an AiError's own
 * message, or a 500. Only the kind of an unexpected error is logged, never its
 * message, which can hold what was read from a medical record.
 */
export function aiFailure(err: unknown, task: string): Response {
  if (err instanceof AiError) return error(err.status, err.message);
  console.error(`${task} failed:`, err instanceof Error ? err.name : "unknown error");
  return error(500, `${task} failed`);
}
