import { and, eq, or } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Db } from "../db";
import { attachments, files, pets } from "../db/schema";
import type { AppContext } from "../http";
import { readTools } from "./read";
import type { RecordTool } from "./tool";
import { writeTools } from "./write";

/** Everything a model can do with the household's records. */
export const recordTools = (ctx: AppContext): RecordTool[] => [...readTools(ctx), ...writeTools(ctx)];

/**
 * Whether a stored file belongs to a pet: filed under it (on a visit, a lab
 * report or on its own), its photo, or the small preview of one of those.
 */
export function isPetFile(db: Db, petId: number, fileId: number): boolean {
  const original = alias(files, "original");
  const isIt = or(eq(original.id, fileId), eq(original.previewId, fileId));
  const filed = db
    .select({ id: original.id })
    .from(attachments)
    .innerJoin(original, eq(original.id, attachments.fileId))
    .where(and(eq(attachments.petId, petId), isIt))
    .get();
  const photo = () =>
    db
      .select({ id: original.id })
      .from(pets)
      .innerJoin(original, eq(original.id, pets.photoFileId))
      .where(and(eq(pets.id, petId), isIt))
      .get();
  return !!(filed ?? photo());
}
