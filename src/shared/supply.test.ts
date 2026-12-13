import { expect, test } from "bun:test";
import { runOutDate, supplyStatus, type Supplied } from "./supply";

const medication = (fields: Partial<Supplied> = {}): Supplied => ({
  startDate: "2026-01-01",
  endDate: null,
  dosesPerDay: 2,
  amountPerDose: 0.5,
  supplyWarnDays: 7,
  refillsRemaining: 2,
  ...fields,
});
const counted = (quantity: number, date = "2026-11-01") => ({ date, quantity });

test("half a tablet twice a day uses one tablet a day from the day of the count", () => {
  // 30 tablets cover Nov 1 to Nov 30; Dec 1 is the first day without its doses.
  expect(runOutDate(medication(), counted(30))).toBe("2026-12-01");
  expect(runOutDate(medication({ amountPerDose: 1 }), counted(30))).toBe("2026-11-16");
  expect(runOutDate(medication({ dosesPerDay: 1 }), counted(30))).toBe("2026-12-31");
});

test("a day the supply only partly covers is the day it runs out", () => {
  // Five tablets at one twice a day: two whole days, and one tablet short on the third.
  expect(runOutDate(medication({ amountPerDose: 1 }), counted(5))).toBe("2026-11-03");
  expect(runOutDate(medication(), counted(0.5))).toBe("2026-11-01");
  expect(runOutDate(medication(), counted(0))).toBe("2026-11-01");
});

test("fractions are counted exactly, with no floating-point drift", () => {
  // 0.9 / (0.1 * 3) is 2.9999999999999996 in floating point; it is three days.
  expect(runOutDate(medication({ amountPerDose: 0.1, dosesPerDay: 3 }), counted(0.9))).toBe("2026-11-04");
  // 0.25 ml twice a day from a 7.5 ml bottle: fifteen days.
  expect(runOutDate(medication({ amountPerDose: 0.25 }), counted(7.5))).toBe("2026-11-16");
  expect(runOutDate(medication({ amountPerDose: 0.7, dosesPerDay: 3 }), counted(2.1))).toBe("2026-11-02");
});

test("a supply counted before the medication starts is used from its first day", () => {
  expect(runOutDate(medication({ startDate: "2026-11-10" }), counted(10))).toBe("2026-11-20");
});

test("there is no estimate without doses per day, an amount per dose and a count", () => {
  expect(runOutDate(medication({ dosesPerDay: null }), counted(30))).toBeNull();
  expect(runOutDate(medication({ amountPerDose: null }), counted(30))).toBeNull();
  expect(runOutDate(medication(), null)).toBeNull();
  // An amount too small to count in thousandths, and a quantity that would last over a hundred years.
  expect(runOutDate(medication({ amountPerDose: 1e-10 }), counted(30))).toBeNull();
  expect(runOutDate(medication({ amountPerDose: 0.001, dosesPerDay: 1 }), counted(100_000))).toBeNull();
  expect(runOutDate(medication({ amountPerDose: 0.001, dosesPerDay: 1 }), counted(36.5))).toBe("2126-10-08");
});

test("the supply is low once it runs out within the warning days, and out from the day it runs out", () => {
  const status = (today: string, fields: Partial<Supplied> = {}) =>
    supplyStatus(medication(fields), counted(30), today);
  expect(status("2026-11-23")).toEqual({ runsOutOn: "2026-12-01", low: false, out: false, renew: false });
  // Seven days of doses left, today's included.
  expect(status("2026-11-24")).toEqual({ runsOutOn: "2026-12-01", low: true, out: false, renew: false });
  expect(status("2026-11-30")).toMatchObject({ low: true, out: false });
  expect(status("2026-12-01")).toMatchObject({ low: true, out: true });
  expect(status("2026-12-09")).toMatchObject({ low: true, out: true });
  // No warning days entered: the date is still estimated, and nothing warns.
  expect(status("2026-11-30", { supplyWarnDays: null })).toMatchObject({ runsOutOn: "2026-12-01", low: false });
  expect(status("2026-12-01", { supplyWarnDays: null })).toMatchObject({ low: false, out: true });
});

test("the prescription needs renewing when no refills remain, not when refills are not tracked", () => {
  const renew = (refillsRemaining: number | null) =>
    supplyStatus(medication({ refillsRemaining }), counted(30), "2026-11-30")!.renew;
  expect(renew(0)).toBe(true);
  expect(renew(1)).toBe(false);
  expect(renew(null)).toBe(false);
});

test("nothing is estimated for a medication that has ended, a supply that outlasts it, or a pet that has died", () => {
  const today = "2026-11-30";
  expect(supplyStatus(medication({ endDate: "2026-11-20" }), counted(30), today)).toBeNull();
  // The course's last day is the last day the supply covers.
  expect(supplyStatus(medication({ endDate: "2026-11-30" }), counted(30), today)).toBeNull();
  expect(supplyStatus(medication({ endDate: "2026-12-01" }), counted(30), today)).toMatchObject({ low: true });
  expect(supplyStatus(medication(), counted(30), today, "2026-11-15")).toBeNull();
  expect(supplyStatus(medication(), null, today)).toBeNull();
  // Not started yet: the estimate still shows.
  expect(supplyStatus(medication({ startDate: "2026-12-10" }), counted(30), today)).toMatchObject({
    runsOutOn: "2027-01-09",
    low: false,
  });
});
