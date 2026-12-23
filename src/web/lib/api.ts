import type { DoseConflict } from "../../shared/interactions";

/** Messages for a form's invalid fields, by field name or path ("results.0.unit"). */
export type Errors = Record<string, string>;

/** What a schema found wrong, as the API reports it: the first message for each path. */
export function issuesToErrors(issues: { path: PropertyKey[]; message: string }[] = []): Errors {
  const errors: Errors = {};
  for (const issue of issues) errors[issue.path.join(".")] ??= issue.message;
  return errors;
}

/**
 * An API error; `fields` maps invalid field names to messages on a 400, and
 * `conflicts` lists the interaction rules a refused dose breaks on a 409.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fields: Errors = {},
    readonly conflicts: DoseConflict[] = [],
  ) {
    super(message);
  }
}

/**
 * Whether a page has nothing to show but why: its record was never read, or is gone. After any other
 * failure to read it again the page stays, with any form being filled in on it.
 */
export function unreadable(query: { data: unknown; error: Error | null }): boolean {
  return query.error !== null && (!query.data || (query.error instanceof ApiError && query.error.status === 404));
}

/** The ApiError for a reply that isn't a success, with the server's message when it sent one. */
export async function refusal(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as {
    error?: string;
    fields?: Errors;
    conflicts?: DoseConflict[];
  } | null;
  return new ApiError(body?.error ?? `Request failed (${res.status})`, res.status, body?.fields, body?.conflicts);
}

/**
 * Calls the JSON API. A plain-object body is sent as JSON, FormData as is.
 * Throws an ApiError carrying the server's message on a non-2xx reply.
 */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const json = init.body !== undefined && !(init.body instanceof FormData);
  const res = await fetch(`/api${path}`, {
    method: init.method ?? "GET",
    headers: json ? { "Content-Type": "application/json" } : undefined,
    body: json ? JSON.stringify(init.body) : (init.body as FormData | undefined),
  });
  if (!res.ok) throw await refusal(res);
  return (res.status === 204 ? undefined : await res.json()) as T;
}
