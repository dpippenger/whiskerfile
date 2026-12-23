import type { BunRequest, Server } from "bun";
import { conflictMessage, type DoseConflict } from "../../shared/interactions";
import type { User } from "../db/schema";
import { authedWith, type AppContext } from "../http";
import { calendarRoutes } from "../routes/calendar";
import { healthRoutes } from "../routes/health";
import { labRoutes } from "../routes/labs";
import { petRoutes } from "../routes/pets";
import { recordRoutes } from "../routes/records";
import { registryRoutes } from "../routes/registries";
import { vetRoutes } from "../routes/vets";
import { fieldErrors, ToolError } from "./tool";

// A tool changes a record by running the same route handler the forms call, in
// process, so there is one set of rules for what may be saved.

function recordRoutesFor(ctx: AppContext, user: User) {
  const authed = authedWith(async () => user);
  return {
    ...petRoutes(ctx, authed),
    ...recordRoutes(ctx, authed),
    ...labRoutes(ctx, authed),
    ...healthRoutes(ctx, authed),
    ...calendarRoutes(ctx, authed),
    ...vetRoutes(ctx, authed),
    ...registryRoutes(ctx, authed),
  };
}

export type RecordRoute = keyof ReturnType<typeof recordRoutesFor>;
type Handler = (req: BunRequest<string>, server: Server<undefined>) => Promise<Response>;

/**
 * Calls a record route as `user` and returns the JSON it answers with. A
 * refusal becomes a ToolError that names each invalid field, by the name
 * `field` gives it: a tool's arguments don't always match the route's body.
 */
export async function callRoute(
  ctx: AppContext,
  user: User,
  method: "POST" | "PUT" | "DELETE",
  route: RecordRoute,
  id: number | undefined,
  body?: object,
  field: (path: string) => string = (path) => path,
): Promise<unknown> {
  const params = { id: String(id) };
  const req = new Request(`http://localhost${route.replace(":id", params.id)}`, {
    method,
    body: body && JSON.stringify(body),
  });
  const handler = (recordRoutesFor(ctx, user)[route] as Record<string, Handler>)[method]!;
  // None of these handlers uses the server object.
  const res = await handler(Object.assign(req, { params }) as unknown as BunRequest<string>, undefined as never);
  if (res.ok) return res.status === 204 ? null : res.json();

  const reply = (await res.json()) as { error: string; fields?: Record<string, string>; conflicts?: DoseConflict[] };
  if (reply.conflicts) {
    throw new ToolError(
      `Not saved: ${reply.conflicts.map(conflictMessage).join(" ")} If the dose really was given, ask the household, then save it with override: true.`,
    );
  }
  if (reply.fields) {
    const named = Object.entries(reply.fields).map(([path, message]) => [field(path), message]);
    throw new ToolError(`Not saved. ${fieldErrors(Object.fromEntries(named))}`);
  }
  throw new ToolError(`Not done: ${reply.error}`);
}
