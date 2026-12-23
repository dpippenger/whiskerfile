import { and, desc, eq, sql } from "drizzle-orm";
import { saveChat, updateChat } from "../../shared/chat";
import { chats, pets } from "../db/schema";
import { error, idParam, parseJson, type AppContext, type Authed } from "../http";

export type SavedChat = Omit<typeof chats.$inferSelect, "userId">;
export type ChatSummary = Omit<SavedChat, "turns">;

const summary = {
  id: chats.id,
  petId: chats.petId,
  title: chats.title,
  updatedAt: chats.updatedAt,
  revision: chats.revision,
};
const owned = (userId: number, id: string) => and(eq(chats.userId, userId), eq(chats.id, idParam(id) ?? 0));
const missing = () => error(404, "Chat not found");
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

export function savedChatRoutes({ db }: AppContext, authed: Authed) {
  return {
    "/api/chats": {
      GET: authed((_req, user) =>
        json(
          db
            .select(summary)
            .from(chats)
            .where(eq(chats.userId, user.id))
            .orderBy(desc(chats.updatedAt), desc(chats.id))
            .all(),
        ),
      ),
      POST: authed(async (req, user) => {
        const parsed = await parseJson(req, saveChat);
        if ("response" in parsed) return parsed.response;
        if (!db.select({ id: pets.id }).from(pets).where(eq(pets.id, parsed.data.petId)).get())
          return error(404, "Pet not found");
        return json(
          db
            .insert(chats)
            .values({ ...parsed.data, userId: user.id, updatedAt: Date.now() })
            .returning(summary)
            .get(),
          201,
        );
      }),
    },
    "/api/chats/:id": {
      GET: authed<"/api/chats/:id">((req, user) => {
        const chat = db
          .select({ ...summary, turns: chats.turns })
          .from(chats)
          .where(owned(user.id, req.params.id))
          .get();
        return chat ? json(chat) : missing();
      }),
      PUT: authed<"/api/chats/:id">(async (req, user) => {
        const parsed = await parseJson(req, updateChat);
        if ("response" in parsed) return parsed.response;
        const { revision, title, turns } = parsed.data;
        const where = owned(user.id, req.params.id);
        // A second tab or device must not silently replace newer messages.
        const updated = db
          .update(chats)
          .set({ title, turns, updatedAt: Date.now(), revision: sql`${chats.revision} + 1` })
          .where(and(where, eq(chats.revision, revision)))
          .returning(summary)
          .get();
        if (updated) return json(updated);
        return db.select({ id: chats.id }).from(chats).where(where).get()
          ? error(409, "This chat changed on another device. Save a copy to keep your changes.")
          : missing();
      }),
      DELETE: authed<"/api/chats/:id">((req, user) => {
        const removed = db.delete(chats).where(owned(user.id, req.params.id)).returning({ id: chats.id }).get();
        return removed ? new Response(null, { status: 204 }) : missing();
      }),
    },
  };
}
