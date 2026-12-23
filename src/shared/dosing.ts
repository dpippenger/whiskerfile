// How a medication's doses are measured, and the amounts offered for each
// measure. The amounts are only the steps a pill or a syringe divides into:
// which one is right comes from the vet or the label, never from here.

export const DOSE_UNITS = ["pill", "ml", "drop", "application", "other"] as const;
export type DoseUnit = (typeof DOSE_UNITS)[number];
export const DOSE_UNIT_LABEL: Record<DoseUnit, string> = {
  pill: "Pills or tablets",
  ml: "Liquid, in ml",
  drop: "Drops",
  application: "Applications (spot-on, cream)",
  other: "Something else",
};

/** What a typed amount is a number of. */
export const DOSE_AMOUNT_LABEL: Record<Exclude<DoseUnit, "other">, string> = {
  pill: "Number of pills",
  ml: "Amount in ml",
  drop: "Number of drops",
  application: "Number of applications",
};

const upTo = (count: number, step = 1) => Array.from({ length: count }, (_, i) => (i + 1) * step);
const STEPS: Record<DoseUnit, number[]> = {
  pill: [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4],
  ml: upTo(20, 0.25),
  drop: upTo(10),
  application: upTo(4),
  other: [],
};

type Measured = {
  doseUnit: DoseUnit | null;
  /** The usual dose, in the unit. */
  amountPerDose: number | null;
  /** The strength or dose as the label words it. */
  dose: string | null;
};

const QUARTERS = ["", "1/4", "1/2", "3/4"];

/** An amount as a person says it: "1/2 pill", "1 1/2 pills", "0.75 ml", "2 drops". */
export function doseText(amount: number, unit: Exclude<DoseUnit, "other">): string {
  if (unit === "ml") return `${amount} ml`;
  const whole = Math.floor(amount);
  const quarter = QUARTERS[(amount - whole) * 4];
  const number =
    unit === "pill" && quarter !== undefined ? [whole || "", quarter].filter(Boolean).join(" ") : String(amount);
  return `${number} ${unit}${amount > 1 ? "s" : ""}`;
}

/** The dose given unless someone says otherwise: the usual amount in its unit, or else the label's words. */
export function usualDose(m: Measured): string | null {
  if (!m.doseUnit || m.doseUnit === "other") return m.dose;
  return m.amountPerDose == null ? null : doseText(m.amountPerDose, m.doseUnit);
}

/** The usual dose with the label's strength, such as "1/2 pill (2.5 mg)", for a line about the medication. */
export function describeDose(m: Measured): string | null {
  const usual = usualDose(m);
  return usual && m.dose && usual !== m.dose ? `${usual} (${m.dose})` : (usual ?? m.dose);
}

/** The amounts to pick from for a unit, smallest first, with the usual one among them. */
export function doseAmounts(unit: DoseUnit, usual: number | null = null): number[] {
  return [...new Set([...STEPS[unit], ...(usual == null ? [] : [usual])])].sort((a, b) => a - b);
}
