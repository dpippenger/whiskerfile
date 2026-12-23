import { addDays, daysBetween } from "./dates";
import { medicationState } from "./health";

// When a medication's supply runs out. Every number is the household's: what
// was on hand and the day it was counted, the amount used per dose, the doses
// per day and the days of warning they want. The estimate follows that
// schedule from the day of the count; the dose log is not read, so a missed
// dose makes the supply last longer than estimated, never shorter.

/** What the estimate reads from a medication. */
export type Supplied = {
  startDate: string;
  endDate: string | null;
  dosesPerDay: number | null;
  /** The usual dose in its unit (pills, ml), a fraction such as 0.5 allowed. */
  amountPerDose: number | null;
  /** How many days before it runs out the supply counts as low; null for no warning. */
  supplyWarnDays: number | null;
  /** Null when refills are not tracked. */
  refillsRemaining: number | null;
};

/** The latest refill or count: what was on hand, and the day that was true. */
export type SupplyCount = { date: string; quantity: number };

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

/**
 * The day a medication's supply runs out, whether it has (`out`), whether that
 * day is within the warning days the household chose (`low`, which stays true
 * once out), and whether the prescription needs renewing because no refills
 * remain. Null when there is no estimate, when the supply lasts through the
 * medication's end date, once the medication has ended, and for a pet that
 * has died.
 */
export function supplyStatus(
  m: Supplied,
  supply: SupplyCount | null,
  today: string,
  deceasedOn: string | null = null,
): { runsOutOn: string; low: boolean; out: boolean; renew: boolean } | null {
  const runsOutOn = medicationState(m, today, deceasedOn) === "past" ? null : runOutDate(m, supply);
  if (!runsOutOn || (m.endDate && runsOutOn > m.endDate)) return null;
  return {
    runsOutOn,
    low: m.supplyWarnDays != null && daysBetween(today, runsOutOn) <= m.supplyWarnDays,
    out: runsOutOn <= today,
    renew: m.refillsRemaining === 0,
  };
}
