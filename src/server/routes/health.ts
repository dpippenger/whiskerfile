import { and, asc, between, desc, eq, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import type { CalendarData } from "../../shared/calendar";
import { addDays } from "../../shared/dates";
import {
  conditionInput,
  medicationDoseInput,
  medicationInput,
  medicationSupplyInput,
  vaccinationInput,
} from "../../shared/health";
import { usualDose } from "../../shared/dosing";
import { doseConflicts, type DoseAt, type DoseConflict, type InteractionRule } from "../../shared/interactions";
import { dosesSince, type SupplyCount } from "../../shared/supply";
import type { Db } from "../db";
import {
  conditions,
  medicationDoses,
  medicationInteractions,
  medications,
  medicationSupplies,
  users,
  vaccinations,
  type Condition,
  type Medication,
  type MedicationDose,
  type MedicationSupply,
  type Vaccination,
} from "../db/schema";
import { deleteById, error, idParam, parseJson, petParam, type AppContext, type Authed } from "../http";
import { unknownVet } from "./vets";

type WithAuthor<T> = T & { author: string };
export type PetHealth = {
  vaccinations: WithAuthor<Vaccination>[];
  /**
   * Each course with its dose log and its refills and counts, the newest of
   * each first, and its rules with the pet's other medications, by drug name.
   */
  medications: (WithAuthor<Medication> & {
    doses: WithAuthor<MedicationDose>[];
    supplies: WithAuthor<MedicationSupply>[];
    interactions: InteractionRule[];
  })[];
  conditions: WithAuthor<Condition>[];
};

/** The day a medication was last given: the latest date in its dose log, null with none. For a select from `medications`. */
const lastDose = sql<string | null>`(select max(date) from medication_doses where medication_id = medications.id)`.as(
  "lastDose",
);

/**
 * The date of every dose logged for each medication that has doses per day,
 * oldest first, by medication id: what the browser counts a day's doses and a
 * course's missed doses from.
 */
function dailyDoseDates(db: Db): Map<number, string[]> {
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
 * quantity and day the browser estimates the supply from, with how many doses
 * of an as-needed medication were logged since (none for any other, whose
 * supply is counted by the day).
 */
function latestSupplies(db: Db): Map<number, SupplyCount> {
  const latest = new Map<number, { date: string; quantity: number; createdAt: number }>();
  const rows = db
    .select({
      medicationId: medicationSupplies.medicationId,
      date: medicationSupplies.date,
      quantity: medicationSupplies.quantity,
      createdAt: medicationSupplies.createdAt,
    })
    .from(medicationSupplies)
    .orderBy(asc(medicationSupplies.date), asc(medicationSupplies.id))
    .all();
  for (const { medicationId, ...supply } of rows) latest.set(medicationId, supply);
  const doses = Map.groupBy(
    db
      .select({
        medicationId: medicationDoses.medicationId,
        date: medicationDoses.date,
        createdAt: medicationDoses.createdAt,
      })
      .from(medicationDoses)
      .innerJoin(medications, eq(medications.id, medicationDoses.medicationId))
      .where(eq(medications.asNeeded, true))
      .all(),
    (dose) => dose.medicationId,
  );
  return new Map(
    [...latest].map(([medicationId, { date, quantity, createdAt }]) => [
      medicationId,
      { date, quantity, dosesSince: dosesSince({ date, createdAt }, doses.get(medicationId) ?? []) },
    ]),
  );
}

/**
 * Every medication that repeats, has an end date or doses per day, or is given as needed, with
 * what the browser works its due dates out from. The dashboard and the
 * calendar both read these.
 */
export function scheduledMedications(db: Db, ...order: SQL[]): CalendarData["medications"] {
  const doseDates = dailyDoseDates(db);
  const supplies = latestSupplies(db);
  return db
    .select({
      id: medications.id,
      petId: medications.petId,
      drug: medications.drug,
      startDate: medications.startDate,
      endDate: medications.endDate,
      repeatEvery: medications.repeatEvery,
      repeatUnit: medications.repeatUnit,
      dosesPerDay: medications.dosesPerDay,
      asNeeded: medications.asNeeded,
      amountPerDose: medications.amountPerDose,
      refillsRemaining: medications.refillsRemaining,
      supplyWarnDays: medications.supplyWarnDays,
      supplyWarnAmount: medications.supplyWarnAmount,
      lastDose,
    })
    .from(medications)
    .where(
      or(
        isNotNull(medications.repeatEvery),
        isNotNull(medications.endDate),
        isNotNull(medications.dosesPerDay),
        medications.asNeeded,
      ),
    )
    .orderBy(...order)
    .all()
    .map((m) => ({ ...m, doseDates: doseDates.get(m.id) ?? [], supply: supplies.get(m.id) ?? null }));
}

/**
 * Every interaction rule that names one of `ids`, by medication id, each
 * read from that medication's side: the other one's id and drug. A rule is one
 * row, so it appears under both of its medications.
 */
function interactionRules(db: Db, ids: number[]): Map<number, InteractionRule[]> {
  const rules = new Map<number, InteractionRule[]>();
  if (ids.length === 0) return rules;
  const rows = db
    .select({
      a: medicationInteractions.medicationAId,
      b: medicationInteractions.medicationBId,
      hoursApart: medicationInteractions.hoursApart,
    })
    .from(medicationInteractions)
    .where(or(inArray(medicationInteractions.medicationAId, ids), inArray(medicationInteractions.medicationBId, ids)))
    .all();
  if (rows.length === 0) return rules;
  const drugs = new Map(
    db
      .select({ id: medications.id, drug: medications.drug })
      .from(medications)
      .where(
        inArray(
          medications.id,
          rows.flatMap((r) => [r.a, r.b]),
        ),
      )
      .all()
      .map((m) => [m.id, m.drug]),
  );
  const add = (id: number, other: number, hoursApart: number | null) => {
    if (!ids.includes(id)) return;
    const list = rules.get(id) ?? [];
    list.push({ medicationId: other, drug: drugs.get(other)!, hoursApart });
    rules.set(id, list);
  };
  for (const { a, b, hoursApart } of rows) {
    add(a, b, hoursApart);
    add(b, a, hoursApart);
  }
  for (const list of rules.values()) {
    list.sort((x, y) => x.drug.localeCompare(y.drug) || x.medicationId - y.medicationId);
  }
  return rules;
}

type InteractionInput = { medicationId: number; hoursApart: number | null; remove: boolean };

/** A 400 when a rule names this medication itself or one that is not the same pet's; nothing otherwise. */
function badInteractions(db: Db, petId: number, id: number | null, list: InteractionInput[]): Response | null {
  const others = list.map((i) => i.medicationId);
  const known =
    others.length === 0
      ? []
      : db
          .select({ id: medications.id })
          .from(medications)
          .where(and(eq(medications.petId, petId), inArray(medications.id, others)))
          .all();
  return known.length === others.length && (id == null || !others.includes(id))
    ? null
    : error(400, "Some fields are invalid", { interactions: "Choose from this pet's other medications" });
}

/**
 * Sets or removes a medication's rule with each medication named, in the
 * caller's transaction. Its rules with any other medication are left alone,
 * so a save from a page that has not seen a newer rule cannot delete it.
 */
function saveInteractions(
  tx: Pick<Db, "delete" | "insert">,
  medication: { id: number; petId: number },
  list: InteractionInput[],
  userId: number,
) {
  const { id, petId } = medication;
  for (const { medicationId, hoursApart, remove } of list) {
    // The lower id is always A, so a pair has one row whichever side it was entered from.
    const pair = { medicationAId: Math.min(id, medicationId), medicationBId: Math.max(id, medicationId) };
    if (remove) {
      tx.delete(medicationInteractions)
        .where(
          and(
            eq(medicationInteractions.medicationAId, pair.medicationAId),
            eq(medicationInteractions.medicationBId, pair.medicationBId),
          ),
        )
        .run();
    } else {
      tx.insert(medicationInteractions)
        .values({ ...pair, petId, hoursApart, createdBy: userId, createdAt: Date.now() })
        .onConflictDoUpdate({
          target: [medicationInteractions.medicationAId, medicationInteractions.medicationBId],
          set: { hoursApart },
        })
        .run();
    }
  }
}

/** The longest gap a rule can ask for is 30 days; a dose with no time adds up to one more. */
const CONFLICT_WINDOW_DAYS = 31;

/**
 * The interaction rules a dose of a medication at `at` would break, judged
 * from the day and time the browser sent and the doses in the database now,
 * so a dose another household member logged a moment ago counts.
 */
function conflictsFor(db: Db, medicationId: number, at: DoseAt): DoseConflict[] {
  const rules = interactionRules(db, [medicationId]).get(medicationId) ?? [];
  if (rules.length === 0) return [];
  const doses = db
    .select({
      medicationId: medicationDoses.medicationId,
      date: medicationDoses.date,
      time: medicationDoses.time,
      author: users.name,
    })
    .from(medicationDoses)
    .innerJoin(users, eq(users.id, medicationDoses.createdBy))
    .where(
      and(
        inArray(
          medicationDoses.medicationId,
          rules.map((r) => r.medicationId),
        ),
        between(medicationDoses.date, addDays(at.date, -CONFLICT_WINDOW_DAYS), addDays(at.date, CONFLICT_WINDOW_DAYS)),
      ),
    )
    .orderBy(desc(medicationDoses.date), desc(medicationDoses.time), desc(medicationDoses.id))
    .all();
  return doseConflicts(at, rules, doses);
}

/** 409 with the rules a dose breaks, for the household to read and overrule. */
const conflictResponse = (conflicts: DoseConflict[]) =>
  Response.json({ error: "This dose breaks a rule with another medication", conflicts }, { status: 409 });

/** A pet's vaccinations, medications and conditions, newest first, with who added each. */
export function petHealth(db: Db, petId: number): PetHealth {
  const doses = db
    .select({ row: medicationDoses, author: users.name })
    .from(medicationDoses)
    .innerJoin(medications, eq(medications.id, medicationDoses.medicationId))
    .innerJoin(users, eq(users.id, medicationDoses.createdBy))
    .where(eq(medications.petId, petId))
    .orderBy(desc(medicationDoses.date), desc(medicationDoses.time), desc(medicationDoses.id))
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
  const courses = db
    .select({ row: medications, author: users.name })
    .from(medications)
    .innerJoin(users, eq(users.id, medications.createdBy))
    .where(eq(medications.petId, petId))
    .orderBy(desc(medications.startDate), desc(medications.id))
    .all();
  const rules = interactionRules(
    db,
    courses.map((c) => c.row.id),
  );
  return {
    vaccinations: db
      .select({ row: vaccinations, author: users.name })
      .from(vaccinations)
      .innerJoin(users, eq(users.id, vaccinations.createdBy))
      .where(eq(vaccinations.petId, petId))
      .orderBy(desc(vaccinations.dateGiven), desc(vaccinations.id))
      .all()
      .map(({ row, author }) => ({ ...row, author })),
    medications: courses.map(({ row, author }) => ({
      ...row,
      author,
      doses: doses.filter((d) => d.medicationId === row.id),
      supplies: supplies.filter((s) => s.medicationId === row.id),
      interactions: rules.get(row.id) ?? [],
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
        const petId = petParam(db, req.params.id);
        if (!petId) return error(404, "Pet not found");
        return Response.json(petHealth(db, petId));
      }),
    },

    "/api/pets/:id/vaccinations": {
      POST: authed<"/api/pets/:id/vaccinations">(async (req, user) => {
        const petId = petParam(db, req.params.id);
        if (!petId) return error(404, "Pet not found");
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
      DELETE: authed<"/api/vaccinations/:id">((req) =>
        deleteById(db, vaccinations, req.params.id, "Vaccination not found"),
      ),
    },

    "/api/pets/:id/medications": {
      POST: authed<"/api/pets/:id/medications">(async (req, user) => {
        const petId = petParam(db, req.params.id);
        if (!petId) return error(404, "Pet not found");
        const parsed = await parseJson(req, medicationInput);
        if ("response" in parsed) return parsed.response;
        const { interactions = [], supply, ...fields } = parsed.data;
        const bad = badInteractions(db, petId, null, interactions);
        if (bad) return bad;
        const row = db.transaction((tx) => {
          const createdAt = Date.now();
          const added = tx
            .insert(medications)
            .values({ ...fields, petId, createdBy: user.id, createdAt })
            .returning()
            .get();
          saveInteractions(tx, added, interactions, user.id);
          // What is on hand as it is added is a count: it takes none of the prescription's refills.
          if (supply) {
            tx.insert(medicationSupplies)
              .values({ ...supply, kind: "count", medicationId: added.id, createdBy: user.id, createdAt })
              .run();
          }
          return added;
        });
        return Response.json(row, { status: 201 });
      }),
    },
    "/api/medications/:id": {
      PUT: authed<"/api/medications/:id">(async (req, user) => {
        const id = idParam(req.params.id);
        const existing = id ? db.select().from(medications).where(eq(medications.id, id)).get() : undefined;
        if (!existing) return error(404, "Medication not found");
        const parsed = await parseJson(req, medicationInput);
        if ("response" in parsed) return parsed.response;
        // The quantity on hand is taken with a new medication only; afterwards it is a supply entry.
        const { interactions, supply: _, ...fields } = parsed.data;
        const bad = interactions && badInteractions(db, existing.petId, existing.id, interactions);
        if (bad) return bad;
        const row = db.transaction((tx) => {
          // Rules the body does not name stay as they are.
          if (interactions) saveInteractions(tx, existing, interactions, user.id);
          return tx.update(medications).set(fields).where(eq(medications.id, existing.id)).returning().get();
        });
        return row ? Response.json(row) : error(404, "Medication not found");
      }),
      DELETE: authed<"/api/medications/:id">((req) =>
        deleteById(db, medications, req.params.id, "Medication not found"),
      ),
    },

    // The dose log: each dose given, with who logged it. Several on one day are fine.
    "/api/medications/:id/doses": {
      POST: authed<"/api/medications/:id/doses">(async (req, user) => {
        const medicationId = idParam(req.params.id);
        const medication = medicationId
          ? db.select().from(medications).where(eq(medications.id, medicationId)).get()
          : undefined;
        if (!medicationId || !medication) return error(404, "Medication not found");
        const parsed = await parseJson(req, medicationDoseInput);
        if ("response" in parsed) return parsed.response;
        const { override, ...dose } = parsed.data;
        const conflicts = override ? [] : conflictsFor(db, medicationId, dose);
        if (conflicts.length > 0) return conflictResponse(conflicts);
        const row = db
          .insert(medicationDoses)
          // Kept with the dose itself, so a later change to the medication doesn't rewrite what was given.
          .values({ dose: usualDose(medication), ...dose, medicationId, createdBy: user.id, createdAt: Date.now() })
          .returning()
          .get();
        return Response.json(row, { status: 201 });
      }),
    },
    "/api/medication-doses/:id": {
      PUT: authed<"/api/medication-doses/:id">(async (req) => {
        const id = idParam(req.params.id);
        const existing = id ? db.select().from(medicationDoses).where(eq(medicationDoses.id, id)).get() : undefined;
        if (!existing) return error(404, "Dose not found");
        const parsed = await parseJson(req, medicationDoseInput);
        if ("response" in parsed) return parsed.response;
        const { override, ...dose } = parsed.data;
        // Only a dose moved to another day or time is judged again; correcting its notes is not.
        const moved = dose.date !== existing.date || dose.time !== existing.time;
        const conflicts = moved && !override ? conflictsFor(db, existing.medicationId, dose) : [];
        if (conflicts.length > 0) return conflictResponse(conflicts);
        const row = db.update(medicationDoses).set(dose).where(eq(medicationDoses.id, existing.id)).returning().get();
        return row ? Response.json(row) : error(404, "Dose not found");
      }),
      DELETE: authed<"/api/medication-doses/:id">((req) =>
        deleteById(db, medicationDoses, req.params.id, "Dose not found"),
      ),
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
      DELETE: authed<"/api/medication-supplies/:id">((req) =>
        deleteById(db, medicationSupplies, req.params.id, "Supply entry not found"),
      ),
    },

    "/api/pets/:id/conditions": {
      POST: authed<"/api/pets/:id/conditions">(async (req, user) => {
        const petId = petParam(db, req.params.id);
        if (!petId) return error(404, "Pet not found");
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
      DELETE: authed<"/api/conditions/:id">((req) => deleteById(db, conditions, req.params.id, "Condition not found")),
    },
  };
}
