import { asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import {
  conditionInput,
  medicationDoseInput,
  medicationInput,
  medicationSupplyInput,
  vaccinationInput,
} from "../../shared/health";
import type { SupplyCount } from "../../shared/supply";
import type { Db } from "../db";
import {
  conditions,
  medicationDoses,
  medications,
  medicationSupplies,
  pets,
  users,
  vaccinations,
  type Condition,
  type Medication,
  type MedicationDose,
  type MedicationSupply,
  type Vaccination,
} from "../db/schema";
import { error, idParam, parseJson, type AppContext, type Authed } from "../http";
import { unknownVet } from "./vets";

type WithAuthor<T> = T & { author: string };
export type PetHealth = {
  vaccinations: WithAuthor<Vaccination>[];
  /** Each course with its dose log and its refills and counts, the newest of each first. */
  medications: (WithAuthor<Medication> & {
    doses: WithAuthor<MedicationDose>[];
    supplies: WithAuthor<MedicationSupply>[];
  })[];
  conditions: WithAuthor<Condition>[];
};

/** The day a medication was last given: the latest date in its dose log, null with none. For a select from `medications`. */
export const lastDose = sql<
  string | null
>`(select max(date) from medication_doses where medication_id = medications.id)`.as("lastDose");

/**
 * The date of every dose logged for each medication that has doses per day,
 * oldest first, by medication id: what the browser counts a day's doses and a
 * course's missed doses from.
 */
export function dailyDoseDates(db: Db): Map<number, string[]> {
  const dates = new Map<number, string[]>();
  const rows = db
    .select({ medicationId: medicationDoses.medicationId, date: medicationDoses.date })
    .from(medicationDoses)
    .innerJoin(medications, eq(medications.id, medicationDoses.medicationId))
    .where(isNotNull(medications.dosesPerDay))
    .orderBy(asc(medicationDoses.date), asc(medicationDoses.id))
    .all();
  for (const { medicationId, date } of rows) {
    const list = dates.get(medicationId);
    if (list) list.push(date);
    else dates.set(medicationId, [date]);
  }
  return dates;
}

/**
 * The latest refill or count of each medication, by medication id: the
 * quantity and day the browser estimates the run-out date from.
 */
export function latestSupplies(db: Db): Map<number, SupplyCount> {
  const latest = new Map<number, SupplyCount>();
  const rows = db
    .select({
      medicationId: medicationSupplies.medicationId,
      date: medicationSupplies.date,
      quantity: medicationSupplies.quantity,
    })
    .from(medicationSupplies)
    .orderBy(asc(medicationSupplies.date), asc(medicationSupplies.id))
    .all();
  for (const { medicationId, ...supply } of rows) latest.set(medicationId, supply);
  return latest;
}

const petExists = (db: Db, id: number) => !!db.select({ id: pets.id }).from(pets).where(eq(pets.id, id)).get();

/** A pet's vaccinations, medications and conditions, newest first, with who added each. */
export function petHealth(db: Db, petId: number): PetHealth {
  const doses = db
    .select({ row: medicationDoses, author: users.name })
    .from(medicationDoses)
    .innerJoin(medications, eq(medications.id, medicationDoses.medicationId))
    .innerJoin(users, eq(users.id, medicationDoses.createdBy))
    .where(eq(medications.petId, petId))
    .orderBy(desc(medicationDoses.date), desc(medicationDoses.id))
    .all()
    .map(({ row, author }) => ({ ...row, author }));
  const supplies = db
    .select({ row: medicationSupplies, author: users.name })
    .from(medicationSupplies)
    .innerJoin(medications, eq(medications.id, medicationSupplies.medicationId))
    .innerJoin(users, eq(users.id, medicationSupplies.createdBy))
    .where(eq(medications.petId, petId))
    .orderBy(desc(medicationSupplies.date), desc(medicationSupplies.id))
    .all()
    .map(({ row, author }) => ({ ...row, author }));
  return {
    vaccinations: db
      .select({ row: vaccinations, author: users.name })
      .from(vaccinations)
      .innerJoin(users, eq(users.id, vaccinations.createdBy))
      .where(eq(vaccinations.petId, petId))
      .orderBy(desc(vaccinations.dateGiven), desc(vaccinations.id))
      .all()
      .map(({ row, author }) => ({ ...row, author })),
    medications: db
      .select({ row: medications, author: users.name })
      .from(medications)
      .innerJoin(users, eq(users.id, medications.createdBy))
      .where(eq(medications.petId, petId))
      .orderBy(desc(medications.startDate), desc(medications.id))
      .all()
      .map(({ row, author }) => ({
        ...row,
        author,
        doses: doses.filter((d) => d.medicationId === row.id),
        supplies: supplies.filter((s) => s.medicationId === row.id),
      })),
    conditions: db
      .select({ row: conditions, author: users.name })
      .from(conditions)
      .innerJoin(users, eq(users.id, conditions.createdBy))
      .where(eq(conditions.petId, petId))
      .orderBy(desc(conditions.date), desc(conditions.id))
      .all()
      .map(({ row, author }) => ({ ...row, author })),
  };
}

export function healthRoutes({ db }: AppContext, authed: Authed) {
  return {
    // A pet's vaccinations, medications and conditions, newest first.
    "/api/pets/:id/health": {
      GET: authed<"/api/pets/:id/health">((req) => {
        const petId = idParam(req.params.id);
        if (!petId || !petExists(db, petId)) return error(404, "Pet not found");
        return Response.json(petHealth(db, petId));
      }),
    },

    "/api/pets/:id/vaccinations": {
      POST: authed<"/api/pets/:id/vaccinations">(async (req, user) => {
        const petId = idParam(req.params.id);
        if (!petId || !petExists(db, petId)) return error(404, "Pet not found");
        const parsed = await parseJson(req, vaccinationInput);
        if ("response" in parsed) return parsed.response;
        const badVet = unknownVet(db, parsed.data.vetId);
        if (badVet) return badVet;
        const row = db
          .insert(vaccinations)
          .values({ ...parsed.data, petId, createdBy: user.id, createdAt: Date.now() })
          .returning()
          .get();
        return Response.json(row, { status: 201 });
      }),
    },
    "/api/vaccinations/:id": {
      PUT: authed<"/api/vaccinations/:id">(async (req) => {
        const id = idParam(req.params.id);
        if (!id) return error(404, "Vaccination not found");
        const parsed = await parseJson(req, vaccinationInput);
        if ("response" in parsed) return parsed.response;
        const badVet = unknownVet(db, parsed.data.vetId);
        if (badVet) return badVet;
        const row = db.update(vaccinations).set(parsed.data).where(eq(vaccinations.id, id)).returning().get();
        return row ? Response.json(row) : error(404, "Vaccination not found");
      }),
      DELETE: authed<"/api/vaccinations/:id">((req) => {
        const id = idParam(req.params.id);
        const row = id ? db.delete(vaccinations).where(eq(vaccinations.id, id)).returning().get() : undefined;
        return row ? new Response(null, { status: 204 }) : error(404, "Vaccination not found");
      }),
    },

    "/api/pets/:id/medications": {
      POST: authed<"/api/pets/:id/medications">(async (req, user) => {
        const petId = idParam(req.params.id);
        if (!petId || !petExists(db, petId)) return error(404, "Pet not found");
        const parsed = await parseJson(req, medicationInput);
        if ("response" in parsed) return parsed.response;
        const row = db
          .insert(medications)
          .values({ ...parsed.data, petId, createdBy: user.id, createdAt: Date.now() })
          .returning()
          .get();
        return Response.json(row, { status: 201 });
      }),
    },
    "/api/medications/:id": {
      PUT: authed<"/api/medications/:id">(async (req) => {
        const id = idParam(req.params.id);
        if (!id) return error(404, "Medication not found");
        const parsed = await parseJson(req, medicationInput);
        if ("response" in parsed) return parsed.response;
        const row = db.update(medications).set(parsed.data).where(eq(medications.id, id)).returning().get();
        return row ? Response.json(row) : error(404, "Medication not found");
      }),
      DELETE: authed<"/api/medications/:id">((req) => {
        const id = idParam(req.params.id);
        const row = id ? db.delete(medications).where(eq(medications.id, id)).returning().get() : undefined;
        return row ? new Response(null, { status: 204 }) : error(404, "Medication not found");
      }),
    },

    // The dose log: each dose given, with who logged it. Several on one day are fine.
    "/api/medications/:id/doses": {
      POST: authed<"/api/medications/:id/doses">(async (req, user) => {
        const medicationId = idParam(req.params.id);
        if (
          !medicationId ||
          !db.select({ id: medications.id }).from(medications).where(eq(medications.id, medicationId)).get()
        ) {
          return error(404, "Medication not found");
        }
        const parsed = await parseJson(req, medicationDoseInput);
        if ("response" in parsed) return parsed.response;
        const row = db
          .insert(medicationDoses)
          .values({ ...parsed.data, medicationId, createdBy: user.id, createdAt: Date.now() })
          .returning()
          .get();
        return Response.json(row, { status: 201 });
      }),
    },
    "/api/medication-doses/:id": {
      PUT: authed<"/api/medication-doses/:id">(async (req) => {
        const id = idParam(req.params.id);
        if (!id) return error(404, "Dose not found");
        const parsed = await parseJson(req, medicationDoseInput);
        if ("response" in parsed) return parsed.response;
        const row = db.update(medicationDoses).set(parsed.data).where(eq(medicationDoses.id, id)).returning().get();
        return row ? Response.json(row) : error(404, "Dose not found");
      }),
      DELETE: authed<"/api/medication-doses/:id">((req) => {
        const id = idParam(req.params.id);
        const row = id ? db.delete(medicationDoses).where(eq(medicationDoses.id, id)).returning().get() : undefined;
        return row ? new Response(null, { status: 204 }) : error(404, "Dose not found");
      }),
    },

    // Refills and counts: what was on hand on a day. The latest one is what the run-out estimate starts from.
    "/api/medications/:id/supplies": {
      POST: authed<"/api/medications/:id/supplies">(async (req, user) => {
        const medicationId = idParam(req.params.id);
        if (
          !medicationId ||
          !db.select({ id: medications.id }).from(medications).where(eq(medications.id, medicationId)).get()
        ) {
          return error(404, "Medication not found");
        }
        const parsed = await parseJson(req, medicationSupplyInput);
        if ("response" in parsed) return parsed.response;
        const row = db.transaction((tx) => {
          // A refill uses one of the refills left; a count of refills that is not kept stays empty.
          if (parsed.data.kind === "refill") {
            tx.update(medications)
              .set({ refillsRemaining: sql`max(${medications.refillsRemaining} - 1, 0)` })
              .where(eq(medications.id, medicationId))
              .run();
          }
          return tx
            .insert(medicationSupplies)
            .values({ ...parsed.data, medicationId, createdBy: user.id, createdAt: Date.now() })
            .returning()
            .get();
        });
        return Response.json(row, { status: 201 });
      }),
    },
    "/api/medication-supplies/:id": {
      // Corrects an entry; the refills left are only changed by recording a refill or on the medication.
      PUT: authed<"/api/medication-supplies/:id">(async (req) => {
        const id = idParam(req.params.id);
        if (!id) return error(404, "Supply entry not found");
        const parsed = await parseJson(req, medicationSupplyInput);
        if ("response" in parsed) return parsed.response;
        const row = db
          .update(medicationSupplies)
          .set(parsed.data)
          .where(eq(medicationSupplies.id, id))
          .returning()
          .get();
        return row ? Response.json(row) : error(404, "Supply entry not found");
      }),
      DELETE: authed<"/api/medication-supplies/:id">((req) => {
        const id = idParam(req.params.id);
        const row = id
          ? db.delete(medicationSupplies).where(eq(medicationSupplies.id, id)).returning().get()
          : undefined;
        return row ? new Response(null, { status: 204 }) : error(404, "Supply entry not found");
      }),
    },

    "/api/pets/:id/conditions": {
      POST: authed<"/api/pets/:id/conditions">(async (req, user) => {
        const petId = idParam(req.params.id);
        if (!petId || !petExists(db, petId)) return error(404, "Pet not found");
        const parsed = await parseJson(req, conditionInput);
        if ("response" in parsed) return parsed.response;
        const row = db
          .insert(conditions)
          .values({ ...parsed.data, petId, createdBy: user.id, createdAt: Date.now() })
          .returning()
          .get();
        return Response.json(row, { status: 201 });
      }),
    },
    "/api/conditions/:id": {
      PUT: authed<"/api/conditions/:id">(async (req) => {
        const id = idParam(req.params.id);
        if (!id) return error(404, "Condition not found");
        const parsed = await parseJson(req, conditionInput);
        if ("response" in parsed) return parsed.response;
        const row = db.update(conditions).set(parsed.data).where(eq(conditions.id, id)).returning().get();
        return row ? Response.json(row) : error(404, "Condition not found");
      }),
      DELETE: authed<"/api/conditions/:id">((req) => {
        const id = idParam(req.params.id);
        const row = id ? db.delete(conditions).where(eq(conditions.id, id)).returning().get() : undefined;
        return row ? new Response(null, { status: 204 }) : error(404, "Condition not found");
      }),
    },
  };
}
