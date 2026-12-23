import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { mcpTokens, users, type McpToken } from "../db/schema";
import { deleteById, parseJson, type AppContext, type Authed } from "../http";
import { newToken } from "../mcp-tokens";

/** A token as Settings lists it: everything but the token itself, which is never kept. */
export type McpTokenRow = Pick<McpToken, "id" | "name" | "last4" | "createdAt" | "lastUsedAt"> & { owner: string };
/** The reply to making one: the only time the token is ever shown. */
export type NewMcpToken = { id: number; token: string };

const tokenInput = z.object({ name: z.string().trim().min(1, "Name is required").max(60) });

export function mcpTokenRoutes({ db }: AppContext, authed: Authed) {
  return {
    "/api/mcp-tokens": {
      // Everyone's, newest first: a token works until it is revoked, whoever made it.
      GET: authed(() =>
        Response.json(
          db
            .select({
              id: mcpTokens.id,
              name: mcpTokens.name,
              last4: mcpTokens.last4,
              createdAt: mcpTokens.createdAt,
              lastUsedAt: mcpTokens.lastUsedAt,
              owner: users.email,
            })
            .from(mcpTokens)
            .innerJoin(users, eq(users.id, mcpTokens.userId))
            .orderBy(desc(mcpTokens.id))
            .all() satisfies McpTokenRow[],
        ),
      ),
      POST: authed(async (req, user) => {
        const parsed = await parseJson(req, tokenInput);
        if ("response" in parsed) return parsed.response;
        const { token, ...stored } = newToken();
        const { id } = db
          .insert(mcpTokens)
          .values({ ...parsed.data, ...stored, userId: user.id, createdAt: Date.now() })
          .returning({ id: mcpTokens.id })
          .get();
        return Response.json({ id, token } satisfies NewMcpToken, { status: 201 });
      }),
    },

    "/api/mcp-tokens/:id": {
      // Anyone in the household may revoke any token, as with a reminder device: it is
      // how access ends for an agent that is lost, or whose owner can no longer sign in.
      DELETE: authed<"/api/mcp-tokens/:id">((req) => deleteById(db, mcpTokens, req.params.id, "Token not found")),
    },
  };
}
