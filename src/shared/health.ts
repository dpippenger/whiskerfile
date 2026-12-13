import { z } from "zod";
import { addDays, addInterval, isFutureDate, isIsoDate } from "./dates";
import { vetIdInput } from "./vets";

// Vaccinations, medications and conditions. Due dates are typed from the
// certificate or the vet's reminder; nothing here derives a schedule or dose.
// A repeating medication's next dose follows from the interval the household
// entered and the last dose they logged, never from a built-in schedule.

const date = z.string().refine(isIsoDate, "Use a valid date");
const optionalDate = z
  .string()
  .refine((s) => s === "" || isIsoDate(s), "Use a valid date")
  .transform((s) => s || null)
  .nullable();
// A day that has already happened (a dose given, a condition seen or resolved).
// A vaccine's next due date and a medication's dates may be in the future.
const noFuture = (s: string) => !isIsoDate(s) || !isFutureDate(s);
const pastDate = date.refine(noFuture, "Can't be in the future");
const pastOptionalDate = z
  .string()
  .refine((s) => s === "" || isIsoDate(s), "Use a valid date")
  .refine(noFuture, "Can't be in the future")
  .transform((s) => s || null)
  .nullable();
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s || null)
    .nullable();
const required = (max: number, message: string) => z.string().trim().min(1, message).max(max);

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

export const medicationInput = z
  .object({
    drug: required(80, "Enter the medication"),
    dose: optionalText(60),
    frequency: optionalText(60),
    startDate: date,
    endDate: optionalDate,
    reason: optionalText(120),
    notes: optionalText(2000),
    // Given every `repeatEvery` days, weeks or months; both empty for a medication that doesn't repeat.
    repeatEvery: z
      .number(REPEAT_COUNT)
      .int(REPEAT_COUNT)
      .min(1, REPEAT_COUNT)
      .max(999, REPEAT_COUNT)
      .nullable()
      .default(null),
    repeatUnit: z.enum(REPEAT_UNITS).nullable().default(null),
  })
  .refine((m) => !m.endDate || m.endDate >= m.startDate, {
    path: ["endDate"],
    message: "Must be on or after the start date",
  })
  .refine((m) => (m.repeatEvery == null) === (m.repeatUnit == null), {
    path: ["repeatEvery"],
    message: "Enter both a number and days, weeks or months",
  });

/** One dose that was given: the day, and anything worth noting about it. */
export const medicationDoseInput = z.object({ date: pastDate, notes: optionalText(2000) });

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

/** Whether a condition is still active: not yet resolved as of today. */
export const isActiveCondition = (c: { resolvedOn: string | null }, today: string) =>
  c.resolvedOn == null || c.resolvedOn > today;
