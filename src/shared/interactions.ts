import { daysBetween, formatDate, formatTime } from "./dates";

// Rules between two medications of one pet: keep their doses a number of hours
// apart, or do not give them together. Every rule and every number of hours is
// what the household entered from the vet or the label; nothing here knows a
// drug. A broken rule is a warning the household can overrule, never a refusal.

/** When a dose was given: the day, and the clock time when one was kept. */
export type DoseAt = { date: string; time: string | null };

/** A medication's rule with another one: `hoursApart` hours between doses, or null for never together. */
export type InteractionRule = { medicationId: number; drug: string; hoursApart: number | null };

/** A dose of another medication, with who logged it. */
export type OtherDose = DoseAt & { medicationId: number; author: string };

/** A rule a dose breaks, and the other medication's dose that breaks it. */
export type DoseConflict = InteractionRule & { dose: DoseAt & { author: string } };

const MINUTES_A_DAY = 1440;

/** The minutes a dose may have been given in, counted from 1970: one minute, or its whole day with no time kept. */
function span({ date, time }: DoseAt): [number, number] {
  const day = daysBetween("1970-01-01", date) * MINUTES_A_DAY;
  if (time == null) return [day, day + MINUTES_A_DAY - 1];
  const [h, m] = time.split(":").map(Number) as [number, number];
  return [day + h * 60 + m, day + h * 60 + m];
}

/**
 * The minutes between two doses by the clock, either order. A dose with no
 * time could have been given at any minute of its day, so the gap is the
 * shortest it could be: a warning too many, never one too few.
 */
export function minutesApart(a: DoseAt, b: DoseAt): number {
  const [aFrom, aTo] = span(a);
  const [bFrom, bTo] = span(b);
  return Math.max(0, bFrom - aTo, aFrom - bTo);
}

/**
 * The rules a dose given at `at` breaks, each with the other medication's
 * nearest dose. A rule in hours is broken by a dose of the other medication
 * less than that many hours before or after; a never-together rule by one
 * given the same day.
 */
export function doseConflicts(at: DoseAt, rules: InteractionRule[], doses: OtherDose[]): DoseConflict[] {
  return rules.flatMap((rule) => {
    const { hoursApart } = rule;
    let nearest: OtherDose | null = null;
    for (const dose of doses) {
      if (dose.medicationId !== rule.medicationId) continue;
      const breaks = hoursApart == null ? dose.date === at.date : minutesApart(at, dose) < hoursApart * 60;
      if (breaks && (!nearest || minutesApart(at, dose) < minutesApart(at, nearest))) nearest = dose;
    }
    if (!nearest) return [];
    const { date, time, author } = nearest;
    return [{ ...rule, dose: { date, time, author } }];
  });
}

const hours = (n: number) => (n === 1 ? "1 hour" : `${n} hours`);

/** "Keep 6 hours apart from Gabapentin", "Not to be given with Meloxicam". */
export const ruleLabel = ({ drug, hoursApart }: Pick<InteractionRule, "drug" | "hoursApart">) =>
  hoursApart == null ? `Not to be given with ${drug}` : `Keep ${hours(hoursApart)} apart from ${drug}`;

/** "Nov 26, 2026 at 8:10 AM", or the day alone for a dose with no time. */
export const doseWhen = ({ date, time }: DoseAt) =>
  time ? `${formatDate(date)} at ${formatTime(time)}` : formatDate(date);

/** What a warning says: the rule, then the dose that breaks it. */
export const conflictMessage = (conflict: DoseConflict) =>
  `${ruleLabel(conflict)}, which ${conflict.dose.author} gave on ${doseWhen(conflict.dose)}.`;
