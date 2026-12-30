import { addDays, daysBetween } from "./dates";
import { medicationState } from "./health";

// When a medication's supply runs out. Every number is the household's: what
// was on hand and the day it was counted, the amount used per dose, the doses
// per day and the days of warning they want. The estimate follows that
// schedule from the day of the count; the dose log is not read, so a missed
// dose makes the supply last longer than estimated, never shorter.
//
// A medication given as needed has no schedule to follow. What is left of it
// is the quantity counted less the usual dose for each dose logged since, and
// it is low at a number of doses left that the household chose, not of days.

/** What the estimate reads from a medication. */
export type Supplied = {
  startDate: string;
  endDate: string | null;
  dosesPerDay: number | null;
  /** The interval of a medication that repeats on one; with no doses per day either it is given as needed. */
  repeatEvery: number | null;
  /** The usual dose in its unit (pills, ml), a fraction such as 0.5 allowed. */
  amountPerDose: number | null;
  /** How many days before it runs out the supply counts as low; null for no warning. */
  supplyWarnDays: number | null;
  /** For an as-needed medication: the supply is low once this many usual doses are left; null for no warning. */
  supplyWarnDoses: number | null;
  /** Null when refills are not tracked. */
  refillsRemaining: number | null;
};

/**
 * The latest refill or count: what was on hand, the day that was true, and
 * how many doses have been logged since (`dosesSince()`).
 */
export type SupplyCount = { date: string; quantity: number; dosesSince: number };

/**
 * How many of `doses` were given after a supply entry was made: those on a
 * later day, and those on its own day that were logged after it was. A dose
 * given earlier on the day of a count is already missing from what was counted.
 */
export const dosesSince = (entry: { date: string; createdAt: number }, doses: { date: string; createdAt: number }[]) =>
  doses.filter((d) => d.date > entry.date || (d.date === entry.date && d.createdAt > entry.createdAt)).length;

// Amounts have at most three decimals, so thousandths are whole numbers and divide without drift.
const thousandths = (amount: number) => Math.round(amount * 1000);

/** A supply that would last longer than this many days (a hundred years) has no estimate. */
const MAX_DAYS = 36_500;

/**
 * The first day the supply no longer covers every dose: the count's day (or
 * the medication's first day, when that is later) plus the whole days of doses
 * the quantity holds. The day of the count takes its doses from the quantity.
 * Null without doses per day, an amount per dose and a count, and for a
 * quantity that would last over a hundred years (a mistyped figure, and a date
 * the calendar could not hold).
 */
export function runOutDate(
  m: Pick<Supplied, "startDate" | "dosesPerDay" | "amountPerDose">,
  supply: SupplyCount | null,
): string | null {
  const perDay = thousandths(m.amountPerDose ?? 0) * (m.dosesPerDay ?? 0);
  if (!supply || perDay <= 0) return null;
  const from = supply.date > m.startDate ? supply.date : m.startDate;
  const days = Math.floor(thousandths(supply.quantity) / perDay);
  return days > MAX_DAYS ? null : addDays(from, days);
}

/** A medication's latest refill or count, from its entries (newest first) and its dose log. */
export function latestCount(
  supplies: { date: string; quantity: number; createdAt: number }[],
  doses: { date: string; createdAt: number }[],
): SupplyCount | null {
  const [latest] = supplies;
  return latest ? { date: latest.date, quantity: latest.quantity, dosesSince: dosesSince(latest, doses) } : null;
}

/**
 * Whether a medication is given as needed: it has no doses per day and no
 * repeat interval, so no dose is ever due and its supply is counted by the
 * doses logged.
 */
export const isAsNeeded = (m: Pick<Supplied, "dosesPerDay" | "repeatEvery">) =>
  m.dosesPerDay == null && m.repeatEvery == null;

/** Whether a medication's supply is kept: it has a usual dose, and doses per day or is given as needed. */
export const supplyKept = (m: Pick<Supplied, "amountPerDose" | "dosesPerDay" | "repeatEvery">) =>
  m.amountPerDose != null && m.repeatEvery == null;

/**
 * What should be left of the latest refill or count as `today` begins, for a
 * new count to be checked against. For a medication with doses per day, the
 * quantity less each day's doses from the day of the count (or the
 * medication's first day, when that is later) to yesterday or its last day;
 * for one given as needed, the quantity less the usual dose for every dose
 * logged since. Never below zero. Null without a count and an amount per dose,
 * and for a medication that repeats on an interval.
 */
export function onHand(
  m: Pick<Supplied, "startDate" | "endDate" | "dosesPerDay" | "repeatEvery" | "amountPerDose">,
  supply: SupplyCount | null,
  today: string,
): number | null {
  const amount = thousandths(m.amountPerDose ?? 0);
  if (!supply || amount <= 0 || m.repeatEvery != null) return null;
  const from = supply.date > m.startDate ? supply.date : m.startDate;
  const until = m.endDate && m.endDate < today ? addDays(m.endDate, 1) : today;
  const doses = isAsNeeded(m) ? supply.dosesSince : Math.max(0, daysBetween(from, until)) * (m.dosesPerDay ?? 0);
  return Math.max(0, thousandths(supply.quantity) - doses * amount) / 1000;
}

/**
 * The day a medication's supply runs out, whether it has (`out`), whether that
 * day is within the warning days the household chose (`low`, which stays true
 * once out), and whether the prescription needs renewing because no refills
 * remain. A medication given as needed has no such day: it carries what is
 * `left` and the whole usual `doses` in that instead, is `out` with no dose
 * left, and is `low` with no more doses left than the household chose. Null when there is no
 * estimate, when the supply lasts through the medication's end date, once the
 * medication has ended, and for a pet that has died.
 */
export function supplyStatus(
  m: Supplied,
  supply: SupplyCount | null,
  today: string,
  deceasedOn: string | null = null,
):
  | { runsOutOn: string; low: boolean; out: boolean; renew: boolean }
  | { runsOutOn: null; left: number; doses: number; low: boolean; out: boolean; renew: boolean }
  | null {
  const past = medicationState(m, today, deceasedOn) === "past";
  if (isAsNeeded(m)) {
    const left = past ? null : onHand(m, supply, today);
    if (left == null) return null;
    const doses = Math.floor(thousandths(left) / thousandths(m.amountPerDose ?? 0));
    return {
      runsOutOn: null,
      left,
      doses,
      low: m.supplyWarnDoses != null && doses <= m.supplyWarnDoses,
      out: doses === 0,
      renew: m.refillsRemaining === 0,
    };
  }
  const runsOutOn = past ? null : runOutDate(m, supply);
  if (!runsOutOn || (m.endDate && runsOutOn > m.endDate)) return null;
  return {
    runsOutOn,
    low: m.supplyWarnDays != null && daysBetween(today, runsOutOn) <= m.supplyWarnDays,
    out: runsOutOn <= today,
    renew: m.refillsRemaining === 0,
  };
}
