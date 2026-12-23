import { and, asc, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { attachmentInput, entryInput, measurementInput, VITALS, type Vital } from "../../shared/records";
import type { Db } from "../db";
import {
  appointments,
  attachments,
  entries,
  files,
  labReports,
  measurements,
  users,
  type Attachment,
  type Entry,
  type Measurement,
  type StoredFile,
} from "../db/schema";
import { deleteById, error, idParam, parseJson, petParam, type AppContext, type Authed } from "../http";
import { unknownVet } from "./vets";
import type { z } from "zod";

export type AttachmentWithFile = Attachment & {
  author: string;
  file: Pick<StoredFile, "mime" | "sizeBytes" | "originalName" | "previewId">;
};
export type EntryWithVitals = Entry & {
  author: string;
  vitals: Partial<Record<Vital, number>>;
  attachments: AttachmentWithFile[];
};
export type MeasurementWithAuthor = Measurement & { author: string };
/** Visits and home exams, plus readings and files recorded outside any visit. */
export type PetRecords = {
  entries: EntryWithVitals[];
  measurements: MeasurementWithAuthor[];
  attachments: AttachmentWithFile[];
};

/** Ids from the list that are not stored files. */
export function unknownFiles(db: Db, ids: number[]): number[] {
  if (ids.length === 0) return [];
  const found = new Set(
    db
      .select({ id: files.id })
      .from(files)
      .where(inArray(files.id, ids))
      .all()
      .map((f) => f.id),
  );
  return ids.filter((id) => !found.has(id));
}

/**
 * Whether a record already carries this document under another row: the same
 * bytes and name, uploaded again after the first upload was attached.
 */
function alreadyAttached(db: Pick<Db, "select">, fileId: number, record: SQL): boolean {
  const twin = alias(files, "twin");
  return !!db
    .select({ id: attachments.id })
    .from(attachments)
    .innerJoin(files, eq(files.id, attachments.fileId))
    .innerJoin(twin, and(eq(twin.sha256, files.sha256), eq(twin.originalName, files.originalName)))
    .where(and(record, eq(twin.id, fileId)))
    .get();
}

/**
 * Makes a visit's or lab report's attachments the given files, in the
 * caller's transaction. All of them take the record's date; omitting
 * `fileIds` changes nothing else.
 */
export function syncAttachments(
  tx: Pick<Db, "select" | "insert" | "update" | "delete">,
  owner: { entryId: number } | { labReportId: number },
  added: Pick<Attachment, "petId" | "date" | "createdBy" | "createdAt">,
  fileIds: number[] | undefined,
) {
  const record =
    "entryId" in owner ? eq(attachments.entryId, owner.entryId) : eq(attachments.labReportId, owner.labReportId);
  tx.update(attachments).set({ date: added.date }).where(record).run();
  if (!fileIds) return;
  const wanted = new Set(fileIds);
  const attached = tx.select().from(attachments).where(record).all();
  for (const a of attached) if (!wanted.has(a.fileId)) tx.delete(attachments).where(eq(attachments.id, a.id)).run();
  const have = new Set(attached.map((a) => a.fileId));
  for (const fileId of wanted) {
    if (have.has(fileId) || alreadyAttached(tx, fileId, record)) continue;
    tx.insert(attachments)
      .values({ ...added, ...owner, fileId })
      .run();
  }
}

/** A pet's attachments, or those that match `where`, with their files and who added each. */
export function attachmentsWithFiles(
  db: Db,
  petId: number,
  where: SQL | undefined,
  ...order: SQL[]
): AttachmentWithFile[] {
  return db
    .select({
      a: attachments,
      author: users.name,
      file: {
        mime: files.mime,
        sizeBytes: files.sizeBytes,
        originalName: files.originalName,
        previewId: files.previewId,
      },
    })
    .from(attachments)
    .innerJoin(users, eq(users.id, attachments.createdBy))
    .innerJoin(files, eq(files.id, attachments.fileId))
    .where(and(eq(attachments.petId, petId), where))
    .orderBy(...order)
    .all()
    .map(({ a, author, file }) => ({ ...a, author, file }));
}

export const unknownFileError = (field: "fileId" | "fileIds") =>
  error(400, "Some fields are invalid", { [field]: "Unknown file" });

/** A 400 response when a visit names an appointment that isn't this pet's, otherwise null. */
function unknownAppointment(db: Db, petId: number, id: number | undefined): Response | null {
  if (id === undefined) return null;
  const found = db
    .select({ id: appointments.id })
    .from(appointments)
    .where(and(eq(appointments.id, id), eq(appointments.petId, petId)))
    .get();
  return found ? null : error(400, "Some fields are invalid", { appointmentId: "Unknown appointment" });
}

/**
 * Saves a visit with its vitals and attached files in one transaction, so they
 * always share its date. Omitting `fileIds` leaves the attached files as they
 * are. A visit booked as an appointment replaces it: the appointment is deleted.
 */
function saveEntry(
  db: Db,
  petId: number,
  userId: number,
  input: z.output<typeof entryInput>,
  existingId?: number,
): Entry | undefined {
  return db.transaction((tx) => {
    const { vitals, fileIds, appointmentId, ...typed } = input;
    // Only a vet visit has a vet.
    const fields = { ...typed, vetId: typed.kind === "vet" ? typed.vetId : null };
    const now = Date.now();
    const entry = existingId
      ? tx
          .update(entries)
          .set({ ...fields, updatedAt: now })
          .where(eq(entries.id, existingId))
          .returning()
          .get()
      : tx
          .insert(entries)
          .values({ ...fields, petId, createdBy: userId, createdAt: now, updatedAt: now })
          .returning()
          .get();
    if (!entry) return undefined;
    if (appointmentId) tx.delete(appointments).where(eq(appointments.id, appointmentId)).run();
    // Only a vet visit can be a lab report's visit.
    if (existingId && entry.kind !== "vet") {
      tx.update(labReports).set({ entryId: null }).where(eq(labReports.entryId, entry.id)).run();
    }

    // Update readings in place rather than replacing them: ids order same-day
    // readings, so a new id would change which reading counts as the latest.
    const existing = tx.select().from(measurements).where(eq(measurements.entryId, entry.id)).all();
    for (const kind of VITALS) {
      const value = vitals[kind];
      const current = existing.find((m) => m.kind === kind);
      if (value == null) {
        if (current) tx.delete(measurements).where(eq(measurements.id, current.id)).run();
      } else if (current) {
        tx.update(measurements).set({ value, date: entry.date }).where(eq(measurements.id, current.id)).run();
      } else {
        tx.insert(measurements)
          .values({
            petId: entry.petId,
            entryId: entry.id,
            kind,
            value,
            date: entry.date,
            createdBy: userId,
            createdAt: now,
          })
          .run();
      }
    }

    const added = { petId: entry.petId, date: entry.date, createdBy: userId, createdAt: now };
    syncAttachments(tx, { entryId: entry.id }, added, fileIds);
    return entry;
  });
}

/** A pet's visits and home exams, and the readings and files recorded outside them, newest first. */
export function petRecords(db: Db, petId: number): PetRecords {
  const entryRows = db
    .select({ entry: entries, author: users.name })
    .from(entries)
    .innerJoin(users, eq(users.id, entries.createdBy))
    .where(eq(entries.petId, petId))
    .orderBy(desc(entries.date), desc(entries.id))
    .all();
  const readings = db
    .select({ m: measurements, author: users.name })
    .from(measurements)
    .innerJoin(users, eq(users.id, measurements.createdBy))
    .where(eq(measurements.petId, petId))
    .orderBy(desc(measurements.date), desc(measurements.id))
    .all();

  const filed = attachmentsWithFiles(db, petId, undefined, desc(attachments.date), desc(attachments.id));

  const vitalsByEntry = new Map<number, Partial<Record<Vital, number>>>();
  for (const { m } of readings) {
    if (m.entryId == null) continue;
    const vitals = vitalsByEntry.get(m.entryId) ?? {};
    vitals[m.kind] = m.value;
    vitalsByEntry.set(m.entryId, vitals);
  }
  return {
    entries: entryRows.map(({ entry, author }) => ({
      ...entry,
      author,
      vitals: vitalsByEntry.get(entry.id) ?? {},
      attachments: filed.filter((a) => a.entryId === entry.id),
    })),
    measurements: readings.filter(({ m }) => m.entryId == null).map(({ m, author }) => ({ ...m, author })),
    // Lab report documents are listed with their report, not here.
    attachments: filed.filter((a) => a.entryId == null && a.labReportId == null),
  };
}

export function recordRoutes({ db }: AppContext, authed: Authed) {
  const standalone = (id: number) =>
    db
      .select()
      .from(measurements)
      .where(and(eq(measurements.id, id), isNull(measurements.entryId)))
      .get();

  return {
    // Visits, home exams and standalone readings, newest first.
    "/api/pets/:id/records": {
      GET: authed<"/api/pets/:id/records">((req) => {
        const petId = petParam(db, req.params.id);
        if (!petId) return error(404, "Pet not found");
        return Response.json(petRecords(db, petId));
      }),
    },

    // Every reading of one kind, oldest first, whether taken at a visit or on its own.
    "/api/pets/:id/measurements": {
      GET: authed<"/api/pets/:id/measurements">((req) => {
        const petId = petParam(db, req.params.id);
        if (!petId) return error(404, "Pet not found");
        const kind = new URL(req.url).searchParams.get("kind");
        if (!VITALS.includes(kind as Vital)) return error(400, `kind must be one of ${VITALS.join(", ")}`);
        return Response.json(
          db
            .select()
            .from(measurements)
            .where(and(eq(measurements.petId, petId), eq(measurements.kind, kind as Vital)))
            .orderBy(asc(measurements.date), asc(measurements.id))
            .all(),
        );
      }),
      POST: authed<"/api/pets/:id/measurements">(async (req, user) => {
        const petId = petParam(db, req.params.id);
        if (!petId) return error(404, "Pet not found");
        const parsed = await parseJson(req, measurementInput);
        if ("response" in parsed) return parsed.response;
        // Other vitals are recorded with a visit; the app can only edit weights on their own.
        if (parsed.data.kind !== "weight") {
          return error(400, "Some fields are invalid", { kind: "Only weight can be recorded on its own" });
        }
        const row = db
          .insert(measurements)
          .values({ ...parsed.data, petId, entryId: null, createdBy: user.id, createdAt: Date.now() })
          .returning()
          .get();
        return Response.json(row, { status: 201 });
      }),
    },

    "/api/pets/:id/entries": {
      POST: authed<"/api/pets/:id/entries">(async (req, user) => {
        const petId = petParam(db, req.params.id);
        if (!petId) return error(404, "Pet not found");
        const parsed = await parseJson(req, entryInput);
        if ("response" in parsed) return parsed.response;
        if (unknownFiles(db, parsed.data.fileIds ?? []).length) return unknownFileError("fileIds");
        const invalid = unknownVet(db, parsed.data.vetId) ?? unknownAppointment(db, petId, parsed.data.appointmentId);
        if (invalid) return invalid;
        return Response.json(saveEntry(db, petId, user.id, parsed.data), { status: 201 });
      }),
    },

    "/api/entries/:id": {
      PUT: authed<"/api/entries/:id">(async (req, user) => {
        const id = idParam(req.params.id);
        const existing = id ? db.select().from(entries).where(eq(entries.id, id)).get() : undefined;
        if (!existing) return error(404, "Entry not found");
        const parsed = await parseJson(req, entryInput);
        if ("response" in parsed) return parsed.response;
        if (unknownFiles(db, parsed.data.fileIds ?? []).length) return unknownFileError("fileIds");
        const invalid =
          unknownVet(db, parsed.data.vetId) ?? unknownAppointment(db, existing.petId, parsed.data.appointmentId);
        if (invalid) return invalid;
        return Response.json(saveEntry(db, existing.petId, user.id, parsed.data, existing.id));
      }),
      DELETE: authed<"/api/entries/:id">((req) => deleteById(db, entries, req.params.id, "Entry not found")),
    },

    // A file filed under the pet on its own, outside any visit.
    "/api/pets/:id/attachments": {
      POST: authed<"/api/pets/:id/attachments">(async (req, user) => {
        const petId = petParam(db, req.params.id);
        if (!petId) return error(404, "Pet not found");
        const parsed = await parseJson(req, attachmentInput);
        if ("response" in parsed) return parsed.response;
        if (unknownFiles(db, [parsed.data.fileId]).length) return unknownFileError("fileId");
        const row = db
          .insert(attachments)
          .values({ ...parsed.data, petId, entryId: null, createdBy: user.id, createdAt: Date.now() })
          .returning()
          .get();
        return Response.json(row, { status: 201 });
      }),
    },

    "/api/attachments/:id": {
      // Label and date of a file filed on its own; a visit's files take the visit's date.
      PUT: authed<"/api/attachments/:id">(async (req) => {
        const id = idParam(req.params.id);
        const existing = id
          ? db
              .select()
              .from(attachments)
              .where(and(eq(attachments.id, id), isNull(attachments.entryId), isNull(attachments.labReportId)))
              .get()
          : undefined;
        if (!existing) return error(404, "Attachment not found");
        const parsed = await parseJson(req, attachmentInput.omit({ fileId: true }));
        if ("response" in parsed) return parsed.response;
        return Response.json(
          db.update(attachments).set(parsed.data).where(eq(attachments.id, existing.id)).returning().get(),
        );
      }),
      // Removes a file filed on its own; the stored file stays (it may be attached
      // elsewhere). A visit's files change with the visit, a report's with the report.
      DELETE: authed<"/api/attachments/:id">((req) => {
        const id = idParam(req.params.id);
        const row = id
          ? db
              .delete(attachments)
              .where(and(eq(attachments.id, id), isNull(attachments.entryId), isNull(attachments.labReportId)))
              .returning()
              .get()
          : undefined;
        return row ? new Response(null, { status: 204 }) : error(404, "Attachment not found");
      }),
    },

    // Only readings taken on their own; a visit's vitals are edited with the visit.
    "/api/measurements/:id": {
      PUT: authed<"/api/measurements/:id">(async (req) => {
        const id = idParam(req.params.id);
        const existing = id ? standalone(id) : undefined;
        if (!existing) return error(404, "Measurement not found");
        const parsed = await parseJson(req, measurementInput);
        if ("response" in parsed) return parsed.response;
        // The kind is fixed once recorded; only the date and value change.
        if (parsed.data.kind !== existing.kind) {
          return error(400, "Some fields are invalid", { kind: "The kind can't be changed" });
        }
        return Response.json(
          db.update(measurements).set(parsed.data).where(eq(measurements.id, existing.id)).returning().get(),
        );
      }),
      DELETE: authed<"/api/measurements/:id">((req) => {
        const id = idParam(req.params.id);
        const existing = id ? standalone(id) : undefined;
        if (!existing) return error(404, "Measurement not found");
        db.delete(measurements).where(eq(measurements.id, existing.id)).run();
        return new Response(null, { status: 204 });
      }),
    },
  };
}
