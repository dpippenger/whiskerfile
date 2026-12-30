import { z } from "zod";
import { addDays, addInterval, daysBetween } from "./dates";
import { DOSE_UNITS } from "./dosing";
import { date, optionalDate, optionalText, optionalTime, pastDate, pastOptionalDate } from "./fields";
import { vetIdInput } from "./vets";

// Vaccinations, medications and conditions. Due dates are typed from the
// certificate or the vet's reminder; nothing here derives a schedule or dose.
// A repeating medication's next dose follows from the interval the household
// entered and the last dose they logged, never from a built-in schedule.
// A course's progress and its missed doses are counted from its own start and
// stop dates and the doses per day the household entered.
// A day that has already happened (a dose given, a condition seen or resolved)
// is a past date. A vaccine's next due date and a medication's dates may be in
// the future.

const required = (max: number, message: string) => z.string().trim().min(1, message).max(max);
/** A whole number from `min` to `max`, or null when left empty; anything else gets `message`. */
const wholeNumber = (min: number, max: number, message: string) =>
  z.number(message).int(message).min(min, message).max(max, message).nullable();

export const vaccinationInput = z
  .object({
    vaccine: required(80, "Enter the vaccine"),
    dateGiven: pastDate,
    dueDate: optionalDate,
    lot: optionalText(40),
    vetId: vetIdInput,
    notes: optionalText(2000),
  })
  .refine((v) => !v.dueDate || v.dueDate >= v.dateGiven, {
    path: ["dueDate"],
    message: "Must be on or after the date given",
  });

/** The units a repeat interval is entered in. */
export const REPEAT_UNITS = ["day", "week", "month"] as const;
export type RepeatUnit = (typeof REPEAT_UNITS)[number];

const REPEAT_COUNT = "Use a whole number from 1 to 999";
const DOSES_PER_DAY = "Use a whole number from 1 to 24";
const AMOUNT = "Use a number above 0, with up to 3 decimals";
const QUANTITY = "Use a number from 0, with up to 3 decimals";
const REFILLS = "Use a whole number from 0 to 99";
const WARN_DAYS = "Use a whole number of days from 1 to 365";
const WARN_DOSES = "Use a whole number of doses from 1 to 9999";
/** The longest gap an interaction rule can ask for: 30 days. */
export const MAX_HOURS_APART = 720;
const HOURS_APART = `Use a whole number of hours from 1 to ${MAX_HOURS_APART}`;
// Amounts keep at most three decimals, so the run-out estimate counts in whole thousandths.
const threeDecimals = (n: number) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6;

/**
 * A rule between this medication and another of the same pet, as the vet or
 * the label gives it: keep their doses `hoursApart` hours apart, or, with no
 * hours, do not give the two together at all. `remove` takes the rule with
 * that medication away instead.
 */
const interactionInput = z.object({
  medicationId: z.number().int().positive(),
  hoursApart: wholeNumber(1, MAX_HOURS_APART, HOURS_APART),
  remove: z.boolean().default(false),
});

/** How a supply entry came about: a refill that was dispensed, or a count of what is left. */
export const SUPPLY_KINDS = ["refill", "count"] as const;

/** What is on hand after a refill or a count, and the day that was true. */
export const medicationSupplyInput = z.object({
  kind: z.enum(SUPPLY_KINDS),
  date: pastDate,
  quantity: z.number(QUANTITY).min(0, QUANTITY).max(100_000, QUANTITY).refine(threeDecimals, QUANTITY),
});

export const medicationInput = z
  .object({
    drug: required(80, "Enter the medication"),
    dose: optionalText(60),
    // What a dose is measured in. The form asks for it; none for a medication added before it did.
    doseUnit: z.enum(DOSE_UNITS).nullable().default(null),
    frequency: optionalText(60),
    startDate: date,
    endDate: optionalDate,
    reason: optionalText(120),
    notes: optionalText(2000),
    // Given every `repeatEvery` days, weeks or months; both empty for a medication that doesn't repeat.
    repeatEvery: wholeNumber(1, 999, REPEAT_COUNT).default(null),
    repeatUnit: z.enum(REPEAT_UNITS).nullable().default(null),
    // How many doses a day the vet or the label says; empty when each day's doses are not ticked off.
    dosesPerDay: wholeNumber(1, 24, DOSES_PER_DAY).default(null),
    // Given when it is needed, on no schedule: its supply is counted by the doses logged, not by the day.
    asNeeded: z.boolean().default(false),
    // The usual dose in its unit, such as 0.5 for half a pill. With doses per day, the supply is estimated from it.
    amountPerDose: z
      .number(AMOUNT)
      .min(0.001, AMOUNT)
      .max(10_000, AMOUNT)
      .refine(threeDecimals, AMOUNT)
      .nullable()
      .default(null),
    refillsRemaining: wholeNumber(0, 99, REFILLS).default(null),
    // How many days before the supply runs out it counts as low; empty for no warning.
    supplyWarnDays: wholeNumber(1, 365, WARN_DAYS).default(null),
    // For an as-needed medication, which has no run-out date: the supply is low once this many doses are left.
    supplyWarnDoses: wholeNumber(1, 9999, WARN_DOSES).default(null),
    // What is on hand as a new medication is added, stored as its first supply entry; a change ignores it.
    supply: medicationSupplyInput.pick({ date: true, quantity: true }).optional(),
    // Whether each dose given is listed on the pet's timeline; off keeps a daily medication from filling it.
    dosesOnTimeline: z.boolean().default(false),
    // The rules to set or remove, one for each medication named; every other rule stays as it is.
    interactions: z
      .array(interactionInput)
      .max(100)
      .refine((list) => new Set(list.map((i) => i.medicationId)).size === list.length, "One rule for each medication")
      .optional(),
  })
  .refine((m) => !m.endDate || m.endDate >= m.startDate, {
    path: ["endDate"],
    message: "Must be on or after the start date",
  })
  .refine((m) => (m.repeatEvery == null) === (m.repeatUnit == null), {
    path: ["repeatEvery"],
    message: "Enter both a number and days, weeks or months",
  })
  // One dose every interval, or so many a day: the two count doses differently.
  .refine((m) => m.repeatEvery == null || m.dosesPerDay == null, {
    path: ["dosesPerDay"],
    message: "Leave empty for a medication that repeats on an interval",
  })
  .refine((m) => !m.asNeeded || (m.repeatEvery == null && m.dosesPerDay == null), {
    path: ["asNeeded"],
    message: "A medication given as needed has no doses per day and no interval",
  })
  // Both are counted in usual doses, so neither means anything without one.
  .refine((m) => m.amountPerDose != null || (!m.supply && m.supplyWarnDoses == null), {
    path: ["amountPerDose"],
    message: "Enter the usual dose, which the supply is counted by",
  });

/**
 * One dose that was given: the day, the clock time where it was given (none
 * for a dose logged before times were kept), how much, and anything worth
 * noting. A new dose that leaves `dose` out is the medication's usual one.
 * `override` logs it although it breaks an interaction rule.
 */
export const medicationDoseInput = z.object({
  date: pastDate,
  time: optionalTime.default(null),
  dose: optionalText(60).optional(),
  notes: optionalText(2000),
  override: z.boolean().default(false),
});

export const CONDITION_KINDS = ["diagnosis", "allergy", "surgery", "dental", "other"] as const;
export const CONDITION_KIND_LABEL = {
  diagnosis: "Diagnosis",
  allergy: "Allergy",
  surgery: "Surgery",
  dental: "Dental",
  other: "Other",
} as const;

export const conditionInput = z
  .object({
    kind: z.enum(CONDITION_KINDS),
    title: required(120, "Enter a title"),
    date: pastDate,
    resolvedOn: pastOptionalDate,
    notes: optionalText(2000),
  })
  .refine((c) => !c.resolvedOn || c.resolvedOn >= c.date, {
    path: ["resolvedOn"],
    message: "Must be on or after the date",
  });

/** Common vaccine names, offered as suggestions only. */
export const VACCINE_SUGGESTIONS = [
  "FVRCP",
  "Rabies",
  "FeLV",
  "DHPP",
  "Bordetella",
  "Leptospirosis",
  "Lyme",
  "Canine influenza",
];

/**
 * How a vaccine's name is matched across doses: case, spaces and punctuation
 * ignored, letters and digits of any script kept. A name with no letters or
 * digits at all is matched as typed.
 */
export function vaccineKey(name: string): string {
  const key = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return key || name.trim().toLowerCase();
}

/** How close a due date counts as "due soon". */
export const DUE_SOON_DAYS = 30;

export type DueStatus = "overdue" | "due-soon";

/** Overdue once the due date has passed, due soon within DUE_SOON_DAYS of it, otherwise nothing. */
export function dueStatus(dueDate: string, today: string): DueStatus | null {
  if (dueDate < today) return "overdue";
  return dueDate <= addDays(today, DUE_SOON_DAYS) ? "due-soon" : null;
}

type Dose = { id: number; vaccine: string; dateGiven: string; dueDate: string | null };

/**
 * For each vaccine, its most recent dose and whether that dose's due date has
 * passed or is near. Earlier doses never raise an alert once a newer dose of
 * the same vaccine exists, and nothing is due for a pet that has died.
 */
export function vaccineStatus<D extends Dose>(doses: D[], today: string, deceasedOn: string | null = null) {
  const latest = new Map<string, D>();
  for (const dose of doses) {
    const key = vaccineKey(dose.vaccine);
    const current = latest.get(key);
    const newer =
      !current || dose.dateGiven > current.dateGiven || (dose.dateGiven === current.dateGiven && dose.id > current.id);
    if (newer) latest.set(key, dose);
  }
  return [...latest.values()]
    .map((dose) => ({ dose, status: !deceasedOn && dose.dueDate ? dueStatus(dose.dueDate, today) : null }))
    .sort((a, b) => a.dose.vaccine.localeCompare(b.dose.vaccine));
}

export type MedicationState = "current" | "upcoming" | "past";

/**
 * Where a medication course stands today: past once it has ended (or the pet
 * has a date of passing — any date, as vaccineStatus reads it), upcoming
 * before it starts, otherwise current.
 */
export function medicationState(
  m: { startDate: string; endDate: string | null },
  today: string,
  deceasedOn: string | null = null,
): MedicationState {
  if (deceasedOn || (m.endDate != null && m.endDate < today)) return "past";
  return m.startDate > today ? "upcoming" : "current";
}

/** Whether a medication is being given today; none are once the pet has died. */
export const isCurrentMedication = (
  m: { startDate: string; endDate: string | null },
  today: string,
  deceasedOn: string | null = null,
) => medicationState(m, today, deceasedOn) === "current";

/** The dates and interval that decide when a repeating medication's next dose is due. */
export type Repeating = {
  startDate: string;
  endDate: string | null;
  repeatEvery: number | null;
  repeatUnit: RepeatUnit | null;
};

/** "Every month", "Every 3 months", "Every 2 weeks". */
export const repeatLabel = (every: number, unit: RepeatUnit) =>
  every === 1 ? `Every ${unit}` : `Every ${every} ${unit}s`;

/**
 * The day the next dose of a repeating medication is due: the interval after
 * the last dose given (`lastDose`, the latest date in its dose log), or the
 * start date while no dose is logged. Null for a medication that doesn't
 * repeat, and when that day falls after the course's end date.
 */
export function nextDoseDue(m: Repeating, lastDose: string | null): string | null {
  if (!m.repeatEvery || !m.repeatUnit) return null;
  const due = lastDose ? addInterval(lastDose, m.repeatEvery, m.repeatUnit) : m.startDate;
  return m.endDate && due > m.endDate ? null : due;
}

/**
 * A repeating medication's next dose and whether it is overdue or due soon,
 * by the rule vaccines follow. Nothing is due once the course has ended or
 * the pet has died.
 */
export function doseDue(
  m: Repeating,
  lastDose: string | null,
  today: string,
  deceasedOn: string | null = null,
): { dueDate: string; status: DueStatus | null } | null {
  const dueDate = medicationState(m, today, deceasedOn) === "past" ? null : nextDoseDue(m, lastDose);
  return dueDate ? { dueDate, status: dueStatus(dueDate, today) } : null;
}

/** How many days a course runs, its first and last day both counted. */
export const courseDays = (startDate: string, endDate: string) => daysBetween(startDate, endDate) + 1;

/** The last day of a course of `days` days, the start date being day 1. */
export const courseEndDate = (startDate: string, days: number) => addDays(startDate, days - 1);

/** The dates and the doses per day that a medication's doses are counted against. */
export type Daily = { startDate: string; endDate: string | null; dosesPerDay: number | null };

/** How many of the doses logged on `doseDates` were given on `day`. */
export const dosesOn = (doseDates: string[], day: string) => doseDates.filter((date) => date === day).length;

/**
 * Doses given against doses expected over a course, from its first day through
 * `through` or its last day, whichever comes first. A day's doses beyond the
 * number expected never make up for another day's missed ones. Null without
 * both an end date and doses per day, and for a pet that has died.
 */
export function courseDoses(
  m: Daily,
  doseDates: string[],
  through: string,
  deceasedOn: string | null = null,
): { given: number; expected: number; missed: number } | null {
  if (!m.dosesPerDay || !m.endDate || deceasedOn) return null;
  const perDay = m.dosesPerDay;
  const last = through < m.endDate ? through : m.endDate;
  const perDate = new Map<string, number>();
  for (const date of doseDates) {
    if (date >= m.startDate && date <= last) perDate.set(date, (perDate.get(date) ?? 0) + 1);
  }
  const counts = [...perDate.values()];
  const expected = Math.max(0, courseDays(m.startDate, last)) * perDay;
  return {
    given: counts.reduce((sum, n) => sum + n, 0),
    expected,
    missed: expected - counts.reduce((sum, n) => sum + Math.min(n, perDay), 0),
  };
}

/**
 * Where a medication being given today stands: `progress` through a course
 * that has an end date ("day 4 of 10"), today's `doses` against the doses per
 * day, and the doses `missed` on the course's earlier days. Null when it has
 * neither an end date nor doses per day, before it starts, after it ends, and
 * for a pet that has died.
 */
export function courseStatus(
  m: Daily,
  doseDates: string[],
  today: string,
  deceasedOn: string | null = null,
): {
  progress: { day: number; days: number } | null;
  doses: { given: number; perDay: number } | null;
  missed: number;
} | null {
  if (medicationState(m, today, deceasedOn) !== "current" || (!m.endDate && !m.dosesPerDay)) return null;
  return {
    progress: m.endDate ? { day: courseDays(m.startDate, today), days: courseDays(m.startDate, m.endDate) } : null,
    doses: m.dosesPerDay ? { given: dosesOn(doseDates, today), perDay: m.dosesPerDay } : null,
    missed: courseDoses(m, doseDates, addDays(today, -1))?.missed ?? 0,
  };
}

/**
 * The day the next dose of a medication with doses per day is due: the last
 * day a dose was logged while that day is short of its doses, the day after
 * once it has them all, or the start date while none is logged. Days skipped
 * before the last dose are missed, not due. Null without doses per day, and
 * when that day falls after the end date.
 */
export function nextDailyDose(m: Daily, doseDates: string[]): string | null {
  if (!m.dosesPerDay) return null;
  const last = doseDates.reduce<string | null>((latest, date) => (latest && latest >= date ? latest : date), null);
  const due =
    last && last >= m.startDate ? (dosesOn(doseDates, last) < m.dosesPerDay ? last : addDays(last, 1)) : m.startDate;
  return m.endDate && due > m.endDate ? null : due;
}

/** Whether a condition is still active: not yet resolved as of today. */
export const isActiveCondition = (c: { resolvedOn: string | null }, today: string) =>
  c.resolvedOn == null || c.resolvedOn > today;
