import { z } from "zod";
import { date, optionalText, optionalTime } from "./fields";
import { dosesOn, nextDailyDose, nextDoseDue, vaccineStatus, type Repeating } from "./health";
import { supplyStatus, type Supplied, type SupplyCount } from "./supply";
import { vetIdInput } from "./vets";

// The calendar lists dates the household typed: a vaccine's due date, a
// course's last day, an appointment. Two dates are worked out: a medication's
// next dose, from the interval or the doses per day the household entered and
// the doses they logged, and the day its supply runs out, from the quantity
// they counted and the amount they use. Nothing here invents a schedule, and
// every status comes from the `today` the caller passes (the browser's own).

/** A visit that is booked but has not happened; its day may be past or future. */
export const appointmentInput = z.object({
  date,
  // Clock time at the clinic, "HH:MM"; empty when only the day is known.
  time: optionalTime,
  vetId: vetIdInput,
  reason: optionalText(200),
  notes: optionalText(2000),
});

export type CalendarPet = { id: number; name: string; chartColor: string; deceasedOn: string | null };
export type CalendarAppointment = {
  id: number;
  petId: number;
  date: string;
  time: string | null;
  vetId: number | null;
  reason: string | null;
  notes: string | null;
};

/** What `GET /api/calendar` returns: stored rows for every pet, with no status. */
export type CalendarData = {
  pets: CalendarPet[];
  vaccinations: { id: number; petId: number; vaccine: string; dateGiven: string; dueDate: string | null }[];
  /**
   * Courses that have an end date, a repeat interval or doses per day, or are given as needed.
   * `lastDose` is the latest date in the dose log; `doseDates` is every date
   * in it, for a course with doses per day only; `supply` is its latest
   * refill or count.
   */
  medications: ({
    id: number;
    petId: number;
    drug: string;
    lastDose: string | null;
    dosesPerDay: number | null;
    doseDates: string[];
    supply: SupplyCount | null;
  } & Repeating &
    Supplied)[];
  appointments: CalendarAppointment[];
};

/**
 * A dose logged for one of a pet's medications, as `GET /api/calendar/doses`
 * returns a month of them: oldest day first and earliest in a day first (a
 * dose with no time before the timed ones). Kept out of `CalendarData`, which
 * the reminders and a pet's page read too: the log only grows.
 */
export type LoggedDose = {
  id: number;
  medicationId: number;
  petId: number;
  drug: string;
  date: string;
  time: string | null;
  dose: string | null;
};

/** `overdue` wants something done (a vaccine to book, a visit to record); `past` does not. */
export type EventStatus = "overdue" | "past" | "today" | "upcoming";

export type CalendarEvent = {
  /** Unique across kinds, e.g. "vaccine-12". */
  key: string;
  date: string;
  time: string | null;
  pet: CalendarPet;
  title: string;
  status: EventStatus;
} & (
  | { kind: "vaccine" }
  | { kind: "medication" }
  /** The next dose of a medication that repeats on an interval or has doses per day. */
  | { kind: "dose" }
  /** The day a medication's supply is estimated to run out. */
  | { kind: "supply" }
  | { kind: "appointment"; appointment: CalendarAppointment }
);

/**
 * Every dated thing coming up or just gone for the living pets, in date order:
 * the due date of each vaccine's latest dose (the dashboard's rule), the last
 * day of each course, the next dose of each medication that repeats or has
 * doses per day, the day each medication's supply runs out, and each appointment. A pet with a date of passing has no events.
 */
export function calendarEvents(data: CalendarData, today: string): CalendarEvent[] {
  const status = (date: string, late: EventStatus): EventStatus =>
    date < today ? late : date === today ? "today" : "upcoming";
  const events: CalendarEvent[] = [];
  for (const pet of data.pets) {
    if (pet.deceasedOn) continue;
    const doses = data.vaccinations.filter((v) => v.petId === pet.id);
    for (const { dose } of vaccineStatus(doses, today)) {
      if (!dose.dueDate) continue;
      events.push({
        kind: "vaccine",
        key: `vaccine-${dose.id}`,
        date: dose.dueDate,
        time: null,
        pet,
        title: `${dose.vaccine} due`,
        status: status(dose.dueDate, "overdue"),
      });
    }
    for (const course of data.medications) {
      if (course.petId !== pet.id) continue;
      if (course.endDate) {
        events.push({
          kind: "medication",
          key: `medication-${course.id}`,
          date: course.endDate,
          time: null,
          pet,
          title: `${course.drug}: last day`,
          status: status(course.endDate, "past"),
        });
      }
      // A medication has an interval or doses per day, never both.
      const due = nextDoseDue(course, course.lastDose) ?? nextDailyDose(course, course.doseDates);
      if (due) {
        // A dose missed on a course that has since ended wants nothing done.
        const ended = course.endDate != null && course.endDate < today;
        // Some of a day's doses given: say so, or the logged ones look lost.
        const given = dosesOn(course.doseDates, due);
        events.push({
          kind: "dose",
          key: `dose-${course.id}`,
          date: due,
          time: null,
          pet,
          title: given ? `${course.drug} due (${given} of ${course.dosesPerDay} given)` : `${course.drug} due`,
          status: status(due, ended ? "past" : "overdue"),
        });
      }
      // A supply that has run out wants a refill or a count until one is recorded.
      // An as-needed medication has no day it runs out, so nothing to show here.
      const supply = supplyStatus(course, course.supply, today);
      if (supply?.runsOutOn) {
        events.push({
          kind: "supply",
          key: `supply-${course.id}`,
          date: supply.runsOutOn,
          time: null,
          pet,
          title: `${course.drug} runs out`,
          status: status(supply.runsOutOn, "overdue"),
        });
      }
    }
    for (const appointment of data.appointments) {
      if (appointment.petId !== pet.id) continue;
      events.push({
        kind: "appointment",
        key: `appointment-${appointment.id}`,
        date: appointment.date,
        time: appointment.time,
        pet,
        title: appointment.reason ?? "Appointment",
        status: status(appointment.date, "overdue"),
        appointment,
      });
    }
  }
  return events.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.time ?? "").localeCompare(b.time ?? "") ||
      a.pet.name.localeCompare(b.pet.name) ||
      a.title.localeCompare(b.title),
  );
}

/** The doses of one medication given to a pet on one day, earliest first. */
export type GivenDoses = {
  /** Unique across days and medications, e.g. "given-2026-12-27-3". */
  key: string;
  date: string;
  pet: CalendarPet;
  drug: string;
  doses: { id: number; time: string | null; dose: string | null }[];
};

/**
 * What the living pets were given, as logged: one entry for each medication
 * on each day it has a dose, by date, then pet name, then drug. History, so
 * it has no status and nothing here is ever due or late.
 */
export function givenDoses(doses: LoggedDose[], pets: CalendarPet[]): GivenDoses[] {
  const groups = new Map<string, GivenDoses>();
  for (const { id, medicationId, petId, drug, date, time, dose } of doses) {
    const pet = pets.find((p) => p.id === petId);
    if (!pet || pet.deceasedOn) continue;
    const key = `given-${date}-${medicationId}`;
    const group = groups.get(key) ?? { key, date, pet, drug, doses: [] };
    group.doses.push({ id, time, dose });
    groups.set(key, group);
  }
  return [...groups.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.pet.name.localeCompare(b.pet.name) || a.drug.localeCompare(b.drug),
  );
}
