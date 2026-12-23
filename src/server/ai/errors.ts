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

const BUSY = /^(overloaded_error|rate_limit_error|rate_limit_exceeded)$/;
const busy = (provider: AiProvider, cause: unknown) =>
  new AiError(`${PROVIDER_LABEL[provider]} is busy. Try again in a minute.`, 503, cause);

/** The message for an answer whose stream broke off, whatever broke it. */
export const lost = (provider: AiProvider, cause?: unknown) =>
  new AiError(
    `The connection to ${PROVIDER_LABEL[provider]} was lost before the answer was finished. Try again.`,
    502,
    cause,
  );

/**
 * The message and status for an error while reading a stream. One that isn't
 * the API's own is a connection that broke, which the SDKs pass on as it came.
 */
export const streamError = (provider: AiProvider, err: unknown): AiError =>
  err instanceof SDK[provider].APIError ? apiError(provider, err) : lost(provider, err);

/** A response that OpenAI accepted and then gave up on: the reason comes in the body of a 200. */
export function openaiFailure(error: OpenAI.Responses.ResponseError | null): AiError {
  if (error?.code === "rate_limit_exceeded") return busy("openai", error);
  if (!error || error.code === "server_error") {
    return new AiError("OpenAI couldn't be reached or failed. Try again later.", 502, error);
  }
  return new AiError(`OpenAI couldn't process this request: ${error.message}`, 422, error);
}

/**
 * The message and status for an error from a provider's SDK; anything else is
 * rethrown as the bug it is. A refused key gets no words from the API, since
 * OpenAI repeats part of the key in them.
 */
export function apiError(provider: AiProvider, err: unknown): AiError {
  const name = PROVIDER_LABEL[provider];
  const { APIError, APIUserAbortError, APIConnectionTimeoutError } = SDK[provider];
  const failure = (message: string, status: number) => new AiError(message, status, err);
  if (err instanceof APIUserAbortError) return failure("The request was stopped.", 499);
  if (err instanceof APIConnectionTimeoutError) {
    return failure(`${name} took too long to answer. Try again, or choose a lower effort in Settings.`, 504);
  }
  if (!(err instanceof APIError)) throw err;

  const said = apiMessage(err.error);
  // OpenAI answers 429 for an empty account too, where waiting a minute doesn't help.
  if (err.status === 402 || err.type === "billing_error" || err.type === "insufficient_quota") {
    return failure(`${name} says this account can't pay for the request: ${said}`, 502);
  }
  // An error in the middle of a stream has a type or code and no status: the reply had begun as a 200.
  if ([err.type, "code" in err && err.code].some((kind) => typeof kind === "string" && BUSY.test(kind))) {
    return busy(provider, err);
  }
  switch (err.status) {
    case 400:
    case 422: {
      // Password-protected and unreadable files land here too; the API says which. The wording
      // only decides whether to add where the model and effort are set.
      const setting = /model|effort|reasoning|fallback/i.test(`${"param" in err ? err.param : ""} ${said}`);
      const hint = setting ? " Check the model and effort in Settings." : "";
      return failure(`${name} couldn't process this request: ${said}${hint}`, 400);
    }
    case 401:
      return failure(`${name} refused the API key. Check the key in Settings.`, 502);
    case 403:
      return failure(`${name} doesn't allow this: ${said} Check the key and the model in Settings.`, 502);
    case 404:
      return failure(`${name} doesn't offer this model to your account. Check the model in Settings.`, 502);
    case 413:
      return failure(`This is too large for ${name} to read. Try a smaller copy.`, 413);
    case 429:
    case 503:
    case 529:
      return busy(provider, err);
    default:
      return failure(`${name} couldn't be reached or failed. Try again later.`, 502);
  }
}

/**
 * What an error is, for the server's log: its name, and the status, type and
 * code a provider gave it. Never its message, which can hold what was read
 * from a medical record, or part of a key.
 */
export function kind(err: unknown): string {
  // OpenAI's SDK names only its classes, not the errors made from them.
  const name = err instanceof Error && (err.name === "Error" ? err.constructor.name : err.name);
  const { status, type, code } = (err ?? {}) as { status?: unknown; type?: unknown; code?: unknown };
  const known = [status, type, code].filter(
    (v) => typeof v === "number" || (typeof v === "string" && /^[\w.-]{1,60}$/.test(v)),
  );
  return [name || "error", ...known].join(" ");
}

/**
 * What to tell the user when `task` ("Reading the document") failed: an
 * AiError as it is, anything else as a 500. The log gets a line with the kind
 * of failure, unless it was the reader who stopped it.
 */
export function explained(err: unknown, task: string): AiError {
  const known = err instanceof AiError;
  if (!known || err.status !== 499) {
    console.error(`${task} failed:`, known && err.cause === undefined ? err.message : kind(known ? err.cause : err));
  }
  return known ? err : new AiError(`${task} failed`, 500);
}

/** The reply when `task` failed. */
export function aiFailure(err: unknown, task: string): Response {
  const { status, message } = explained(err, task);
  return error(status, message);
}
