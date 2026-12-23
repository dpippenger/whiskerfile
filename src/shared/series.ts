import { elapsed } from "./dates";
import { flagResult, type Comparator, type Flag } from "./labs";

// Rules for turning stored readings into chart series. Dates stay calendar
// dates: each becomes midnight UTC, and charts display in UTC, so a point
// never moves a day whatever the viewer's time zone.

/** Midnight UTC of a "YYYY-MM-DD" date, as milliseconds. */
export function dateToUtc(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/** The "YYYY-MM-DD" date of a chart position made by `dateToUtc`. */
export const utcToDate = (x: number): string => new Date(x).toISOString().slice(0, 10);

const DAY = 86_400_000;

/** A stretch of a chart's x axis, as [from, to]. */
export type ZoomWindow = [from: number, to: number];

const PERIODS = [
  { label: "3M", name: "Last 3 months", days: 91 },
  { label: "6M", name: "Last 6 months", days: 182 },
  { label: "1Y", name: "Last year", days: 365 },
  { label: "2Y", name: "Last 2 years", days: 730 },
  { label: "5Y", name: "Last 5 years", days: 1826 },
];

/**
 * The periods worth offering for readings at `xs`: those shorter than the whole
 * history. Each counts back from the latest reading rather than from today, so
 * a pet with no recent readings still has something in every period.
 */
export function chartPeriods(xs: number[]): { label: string; name: string; window: ZoomWindow }[] {
  if (xs.length === 0) return [];
  const last = Math.max(...xs);
  const span = last - Math.min(...xs);
  return PERIODS.filter((p) => p.days * DAY < span).map(({ label, name, days }) => {
    const pad = days * DAY * 0.03;
    return { label, name, window: [last - days * DAY - pad, last + pad] };
  });
}

/**
 * The change at a point since the one before it, and that one's date. Null for
 * the first point, and when either is a limit such as "<0.5", which has no
 * exact number to subtract.
 */
export function changeSince(
  points: { date: string; value: number; comparator?: Comparator | null }[],
  index: number,
): { change: number; date: string } | null {
  const [before, point] = [points[index - 1], points[index]];
  if (!before || !point || before.comparator || point.comparator) return null;
  // Rounded so that 7.9 - 4.6 reads as 3.3.
  return { change: Math.round((point.value - before.value) * 1e6) / 1e6, date: before.date };
}

/** A signed change, such as "+0.12" or "−3"; no sign when it shows as zero. */
export function formatChange(change: number, format: (value: number) => string = String): string {
  const text = format(Math.abs(change));
  return Number(text) === 0 ? text : `${change > 0 ? "+" : "−"}${text}`;
}

/** Age on `date` in years (with fractions), counted from the birth date; null if born later or invalid. */
export function ageInYears(dob: string, date: string): number | null {
  const age = elapsed(dob, date);
  if (!age) return null;
  return age.years + age.months / 12 + age.days / 365.25;
}

/** A plotted lab result. `value` is the number read from `valueText`. */
export type LabPoint = {
  date: string;
  /** Report id: orders results taken on the same day. */
  order: number;
  value: number;
  comparator: Comparator | null;
  valueText: string;
  refLow: number | null;
  refHigh: number | null;
  flag: Flag | null;
};

export type LabSeries = {
  /** The unit every plotted point shares, or null when results carry no unit. */
  unit: string | null;
  points: LabPoint[];
  /** Results left out because they were in another unit. */
  otherUnits: number;
  /** Results left out because they have no number ("Negative", "1,035"). */
  unread: number;
};

export type LabResultInput = {
  date: string;
  order: number;
  valueText: string;
  value: number | null;
  comparator: Comparator | null;
  unit: string | null;
  refLow: number | null;
  refHigh: number | null;
};

const byDate = <T extends { date: string; order: number }>(a: T, b: T) =>
  a.date === b.date ? a.order - b.order : a.date < b.date ? -1 : 1;

/**
 * One test's results for a chart, oldest first. Only one unit is plotted: the
 * unit of the most recent result with a number. Results in other units or
 * without a number are counted, not drawn.
 */
export function labSeries(results: LabResultInput[]): LabSeries {
  const sorted = [...results].sort(byDate);
  const numeric = sorted.filter((r) => r.value != null);
  const unit = numeric.at(-1)?.unit ?? null;
  const same = (u: string | null) => (u ?? "") === (unit ?? "");
  return {
    unit,
    points: numeric
      .filter((r) => same(r.unit))
      .map((r) => ({
        date: r.date,
        order: r.order,
        value: r.value!,
        comparator: r.comparator,
        valueText: r.valueText,
        refLow: r.refLow,
        refHigh: r.refHigh,
        flag: flagResult(r),
      })),
    otherUnits: numeric.filter((r) => !same(r.unit)).length,
    unread: sorted.length - numeric.length,
  };
}

/**
 * The reference range under a series, as [lower, height] pairs per point for
 * a stacked band, with the printed limits themselves. A point without a
 * two-sided range breaks the band, though its one limit is still drawn; the
 * chart option stretches the band past the first and last result so each
 * sits over its own range.
 */
export function rangeBand(points: Pick<LabPoint, "date" | "refLow" | "refHigh">[]) {
  return points.map((p) => {
    const x = dateToUtc(p.date);
    const both = p.refLow != null && p.refHigh != null && p.refHigh >= p.refLow;
    return {
      x,
      low: both ? p.refLow! : null,
      height: both ? p.refHigh! - p.refLow! : null,
      refLow: p.refLow,
      refHigh: p.refHigh,
    };
  });
}

export type ComparePet = { petId: number; name: string; dob: string | null; results: LabResultInput[] };
export type CompareAxis = "date" | "age";

/** Why a pet is missing from a comparison. */
export type LeftOut = {
  petId: number;
  name: string;
  reason: "no-data" | "other-unit" | "no-birth-date" | "before-birth";
};

/**
 * Several pets' results for one test on one chart. Only one unit is plotted:
 * the unit of the most recent numeric result across all pets; a pet with no
 * result in that unit is left out and named. Against age, a pet without a
 * birth date is left out too. Points are [x, value] with x a UTC date or an
 * age in years. A plotted pet's results that can't be drawn are counted on
 * its entry, never dropped silently.
 */
export function compareSeries(pets: ComparePet[], axis: CompareAxis) {
  const plotted: {
    petId: number;
    name: string;
    points: (LabPoint & { x: number })[];
    /** Results left out because they were in another unit. */
    otherUnits: number;
    /** Results left out because they have no number. */
    unread: number;
    /** Results left out because they predate the birth date, on the age axis. */
    beforeBirth: number;
  }[] = [];
  const leftOut: LeftOut[] = [];
  const leave = (pet: ComparePet, reason: LeftOut["reason"]) =>
    leftOut.push({ petId: pet.petId, name: pet.name, reason });
  const xOf = (pet: ComparePet, date: string) => (axis === "date" ? dateToUtc(date) : ageInYears(pet.dob!, date));

  // Each pet's results that can be placed on this axis; only those choose the unit.
  const placeable: { pet: ComparePet; results: LabResultInput[]; unread: number; beforeBirth: number }[] = [];
  for (const pet of pets) {
    const numeric = pet.results.filter((r) => r.value != null);
    if (numeric.length === 0) leave(pet, "no-data");
    else if (axis === "age" && !pet.dob) leave(pet, "no-birth-date");
    else {
      // Against age, results dated before the birth date can't be placed.
      const results = numeric.filter((r) => xOf(pet, r.date) != null);
      if (results.length === 0) leave(pet, "before-birth");
      else
        placeable.push({
          pet,
          results,
          unread: pet.results.length - numeric.length,
          beforeBirth: numeric.length - results.length,
        });
    }
  }
  const latest = placeable
    .flatMap((p) => p.results)
    .sort((a, b) => (a.date === b.date ? a.order - b.order : a.date < b.date ? -1 : 1))
    .at(-1);
  const unit = latest?.unit ?? null;

  for (const { pet, results, unread, beforeBirth } of placeable) {
    const points = labSeries(results.filter((r) => (r.unit ?? "") === (unit ?? ""))).points.map((p) => ({
      ...p,
      x: xOf(pet, p.date)!,
    }));
    if (points.length === 0) leave(pet, "other-unit");
    else
      plotted.push({
        petId: pet.petId,
        name: pet.name,
        points,
        otherUnits: results.length - points.length,
        unread,
        beforeBirth,
      });
  }
  leftOut.sort((a, b) => a.name.localeCompare(b.name));
  return { unit, plotted, leftOut };
}
