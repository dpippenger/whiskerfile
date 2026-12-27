import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { appointmentInput, type CalendarData, type LoggedDose } from "../../shared/calendar";
import { isIsoMonth } from "../../shared/dates";
import type { Db } from "../db";
import { appointments, medicationDoses, medications, pets, vaccinations } from "../db/schema";
import { deleteById, error, idParam, parseJson, petParam, type AppContext, type Authed } from "../http";
import { scheduledMedications } from "./health";
import { unknownVet } from "./vets";

/**
 * Every pet's dated records as stored. What is due, late or today depends on
 * the reader's date, so the browser works it out (calendarEvents); nothing
 * here reads the server's clock. The daily reminders read the same rows.
 */
export function calendarData(db: Db): CalendarData {
  return {
    pets: db
      .select({ id: pets.id, name: pets.name, chartColor: pets.chartColor, deceasedOn: pets.deceasedOn })
      .from(pets)
      .orderBy(asc(sql`${pets.name} collate nocase`))
      .all(),
    vaccinations: db
      .select({
        id: vaccinations.id,
        petId: vaccinations.petId,
        vaccine: vaccinations.vaccine,
        dateGiven: vaccinations.dateGiven,
        dueDate: vaccinations.dueDate,
      })
      .from(vaccinations)
      .orderBy(asc(vaccinations.id))
      .all(),
    medications: scheduledMedications(db, asc(medications.id)),
    appointments: db
      .select({
        id: appointments.id,
        petId: appointments.petId,
        date: appointments.date,
        time: appointments.time,
        vetId: appointments.vetId,
        reason: appointments.reason,
        notes: appointments.notes,
      })
      .from(appointments)
      .orderBy(asc(appointments.id))
      .all(),
  };
}

/** Every dose logged in a month (`YYYY-MM`), for any medication: oldest day first, then by the time given. */
function loggedDoses(db: Db, month: string): LoggedDose[] {
  return db
    .select({
      id: medicationDoses.id,
      medicationId: medicationDoses.medicationId,
      petId: medications.petId,
      drug: medications.drug,
      date: medicationDoses.date,
      time: medicationDoses.time,
      dose: medicationDoses.dose,
    })
    .from(medicationDoses)
    .innerJoin(medications, eq(medications.id, medicationDoses.medicationId))
    .where(and(gte(medicationDoses.date, `${month}-01`), lte(medicationDoses.date, `${month}-31`)))
    .orderBy(asc(medicationDoses.date), asc(medicationDoses.time), asc(medicationDoses.id))
    .all();
}

export function calendarRoutes({ db }: AppContext, authed: Authed) {
  return {
    "/api/calendar": { GET: authed(() => Response.json(calendarData(db))) },

    // The month is the one the browser is showing; the server's clock has no say in it.
    "/api/calendar/doses": {
      GET: authed((req) => {
        const month = new URL(req.url).searchParams.get("month") ?? "";
        return isIsoMonth(month) ? Response.json(loggedDoses(db, month)) : error(400, "Name a month as YYYY-MM");
      }),
    },

    "/api/pets/:id/appointments": {
      POST: authed<"/api/pets/:id/appointments">(async (req, user) => {
        const petId = petParam(db, req.params.id);
        if (!petId) return error(404, "Pet not found");
        const parsed = await parseJson(req, appointmentInput);
        if ("response" in parsed) return parsed.response;
        const badVet = unknownVet(db, parsed.data.vetId);
        if (badVet) return badVet;
        const now = Date.now();
        const row = db
          .insert(appointments)
          .values({ ...parsed.data, petId, createdBy: user.id, createdAt: now, updatedAt: now })
          .returning()
          .get();
        return Response.json(row, { status: 201 });
      }),
    },

    "/api/appointments/:id": {
      // Replaces every editable field; the appointment stays on its pet.
      PUT: authed<"/api/appointments/:id">(async (req) => {
        const id = idParam(req.params.id);
        if (!id) return error(404, "Appointment not found");
        const parsed = await parseJson(req, appointmentInput);
        if ("response" in parsed) return parsed.response;
        const badVet = unknownVet(db, parsed.data.vetId);
        if (badVet) return badVet;
        const row = db
          .update(appointments)
          .set({ ...parsed.data, updatedAt: Date.now() })
          .where(eq(appointments.id, id))
          .returning()
          .get();
        return row ? Response.json(row) : error(404, "Appointment not found");
      }),
      DELETE: authed<"/api/appointments/:id">((req) =>
        deleteById(db, appointments, req.params.id, "Appointment not found"),
      ),
    },
  };
}
