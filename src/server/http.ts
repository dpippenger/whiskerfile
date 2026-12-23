import type { BunRequest, Server } from "bun";
import { eq } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { z } from "zod";
import type { AiProvider } from "../shared/ai";
import type { ConnectAi } from "./ai/provider";
import type { Authenticate } from "./auth";
import type { BackupContext } from "./backup";
import type { Db } from "./db";
import { pets, type User } from "./db/schema";
import type { Push } from "./push";
import type { RenderPdf } from "./report/pdf";

/**
 * What routes share: the database and folders, the PDF printer when Chromium
 * is configured, the way to an AI provider with the API keys from the
 * environment, and the sender of push notifications.
 */
export type AppContext = BackupContext & {
  renderPdf?: RenderPdf;
  connectAi: ConnectAi;
  /** Used while no key is saved for the provider in Settings; "" when unset. Read through loadAi. */
  envKeys: Record<AiProvider, string>;
  push: Push;
};

export type Handler<P extends string> = (
  req: BunRequest<P>,
  user: User,
  server: Server<undefined>,
) => Response | Promise<Response>;

export const error = (status: number, message: string, fields?: Record<string, string>) =>
  Response.json(fields ? { error: message, fields } : { error: message }, { status });

/**
 * Whether another site's page sent this write. The browser adds the visitor's Access cookie to a form
 * posted from anywhere, so the token alone doesn't show that the user meant it. A request without the
 * header isn't from a page (a script), or reached the app over plain http.
 */
function crossSiteWrite(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD") return false;
  const site = req.headers.get("Sec-Fetch-Site");
  return site !== null && site !== "same-origin" && site !== "none";
}

/**
 * Wraps a handler so it runs only for a signed-in user; everyone else gets
 * 401, and a write sent by another site's page gets 403.
 */
export function authedWith(authenticate: Authenticate) {
  return <P extends string>(handler: Handler<P>) =>
    async (req: BunRequest<P>, server: Server<undefined>) => {
      const user = await authenticate(req);
      if (!user) return error(401, "Not signed in");
      if (crossSiteWrite(req)) return error(403, "Requests from other sites are refused");
      return handler(req, user, server);
    };
}

export type Authed = ReturnType<typeof authedWith>;

/** A positive integer route id, or null for anything else ("1.5", "abc", "0"). */
export function idParam(value: string | undefined): number | null {
  return value && /^[1-9]\d{0,15}$/.test(value) ? Number(value) : null;
}

/** The pet a route id names, or null when there is none. */
export function petParam(db: Db, value: string): number | null {
  const id = idParam(value);
  return id && db.select({ id: pets.id }).from(pets).where(eq(pets.id, id)).get() ? id : null;
}

/** Deletes the row a route id names: 204, or 404 with `missing` when there is none. */
export function deleteById(
  db: Db,
  table: SQLiteTable & { id: SQLiteColumn },
  value: string,
  missing: string,
): Response {
  const id = idParam(value);
  const row = id ? db.delete(table).where(eq(table.id, id)).returning().get() : undefined;
  return row ? new Response(null, { status: 204 }) : error(404, missing);
}

/**
 * Parses a JSON body with a schema. Returns the data, or a 400 response
 * naming each invalid field (keyed by its path, e.g. "deceasedOn").
 */
export async function parseJson<S extends z.ZodType>(
  req: Request,
  schema: S,
): Promise<{ data: z.output<S> } | { response: Response }> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return { response: error(400, "Request body must be JSON") };
  }
  const result = schema.safeParse(body);
  if (result.success) return { data: result.data };
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join(".") || "_"] ??= issue.message;
  return { response: error(400, "Some fields are invalid", fields) };
}
