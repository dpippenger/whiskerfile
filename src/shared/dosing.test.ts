import { expect, test } from "bun:test";
import { describeDose, doseAmounts, doseText, usualDose } from "./dosing";

const medication = (fields: object = {}) => ({
  doseUnit: "pill" as const,
  amountPerDose: 0.5,
  dose: "2.5 mg",
  ...fields,
});

test("amounts read as a person says them", () => {
  expect([0.25, 0.5, 0.75, 1, 1.5, 2, 2.25].map((n) => doseText(n, "pill"))).toEqual([
    "1/4 pill",
    "1/2 pill",
    "3/4 pill",
    "1 pill",
    "1 1/2 pills",
    "2 pills",
    "2 1/4 pills",
  ]);
  // Not a quarter: the number as typed.
  expect(doseText(0.333, "pill")).toBe("0.333 pill");
  expect([0.25, 1, 2.5].map((n) => doseText(n, "ml"))).toEqual(["0.25 ml", "1 ml", "2.5 ml"]);
  expect([1, 3].map((n) => doseText(n, "drop"))).toEqual(["1 drop", "3 drops"]);
  expect([1, 2].map((n) => doseText(n, "application"))).toEqual(["1 application", "2 applications"]);
});

test("pills are offered in quarters and liquid in quarter millilitres, with the usual amount among them", () => {
  expect(doseAmounts("pill")).toEqual([0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]);
  expect(doseAmounts("ml").slice(0, 5)).toEqual([0.25, 0.5, 0.75, 1, 1.25]);
  expect(doseAmounts("ml").at(-1)).toBe(5);
  expect(doseAmounts("ml", 0.3).slice(0, 3)).toEqual([0.25, 0.3, 0.5]);
  expect(doseAmounts("pill", 1)).toEqual(doseAmounts("pill"));
  expect(doseAmounts("other")).toEqual([]);
});

test("the usual dose is the amount in its unit, or the label's words when it isn't measured", () => {
  expect(usualDose(medication())).toBe("1/2 pill");
  // The label's strength is not an amount to give.
  expect(usualDose(medication({ amountPerDose: null }))).toBeNull();
  expect(usualDose(medication({ doseUnit: "other" }))).toBe("2.5 mg");
  expect(usualDose(medication({ doseUnit: null }))).toBe("2.5 mg");

  expect(describeDose(medication())).toBe("1/2 pill (2.5 mg)");
  expect(describeDose(medication({ dose: null }))).toBe("1/2 pill");
  expect(describeDose(medication({ amountPerDose: null }))).toBe("2.5 mg");
  expect(describeDose(medication({ doseUnit: null }))).toBe("2.5 mg");
  expect(describeDose(medication({ amountPerDose: null, dose: null }))).toBeNull();
});
