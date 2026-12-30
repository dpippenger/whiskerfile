import { expect, test } from "bun:test";
import { dosesSince, onHand, runOutDate, supplyStatus, type Supplied } from "./supply";

const medication = (fields: Partial<Supplied> = {}): Supplied => ({
  startDate: "2026-01-01",
  endDate: null,
  repeatEvery: null,
  dosesPerDay: 2,
  amountPerDose: 0.5,
  supplyWarnDays: 7,
  supplyWarnDoses: null,
  refillsRemaining: 2,
  ...fields,
});
const counted = (quantity: number, date = "2026-11-01", dosesSince = 0) => ({ date, quantity, dosesSince });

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

test("what is left of a daily medication is the count less each day's doses since", () => {
  // Half a tablet twice a day: one tablet for each day from the count to yesterday.
  expect(onHand(medication(), counted(30), "2026-11-01")).toBe(30);
  expect(onHand(medication(), counted(30), "2026-11-11")).toBe(20);
  expect(onHand(medication(), counted(30), "2026-12-25")).toBe(0);
  expect(onHand(medication({ amountPerDose: 0.1, dosesPerDay: 3 }), counted(0.9), "2026-11-03")).toBe(0.3);
  // Counted before its first day, and after its last: only the days it is given use any.
  expect(onHand(medication({ startDate: "2026-11-10" }), counted(10), "2026-11-12")).toBe(8);
  expect(onHand(medication({ endDate: "2026-11-05" }), counted(30), "2026-11-20")).toBe(25);
  // The doses logged are not read: it counts by the schedule.
  expect(onHand(medication(), counted(30, "2026-11-01", 9), "2026-11-11")).toBe(20);
  expect(onHand(medication(), null, "2026-11-11")).toBeNull();
  // One that repeats on an interval is not counted.
  expect(onHand(medication({ dosesPerDay: null, repeatEvery: 1 }), counted(30), "2026-11-11")).toBeNull();
  expect(onHand(medication({ amountPerDose: null }), counted(30), "2026-11-11")).toBeNull();
});

const asNeeded = (fields: Partial<Supplied> = {}) =>
  medication({ dosesPerDay: null, supplyWarnDays: null, supplyWarnDoses: 3, ...fields });

test("what is left of an as-needed medication is the count less the doses logged since", () => {
  expect(onHand(asNeeded(), counted(10), "2026-12-25")).toBe(10);
  expect(onHand(asNeeded(), counted(10, "2026-11-01", 5), "2026-12-25")).toBe(7.5);
  expect(onHand(asNeeded({ amountPerDose: 0.1 }), counted(0.9, "2026-11-01", 3), "2026-11-02")).toBe(0.6);
  expect(onHand(asNeeded(), counted(1, "2026-11-01", 5), "2026-12-25")).toBe(0);
  expect(onHand(asNeeded({ amountPerDose: null }), counted(10), "2026-12-25")).toBeNull();
  expect(onHand(asNeeded(), null, "2026-12-25")).toBeNull();
});

test("a dose counts against a supply entry when it was given after the entry was made", () => {
  const entry = { date: "2026-11-10", createdAt: 500 };
  const doses = [
    { date: "2026-11-09", createdAt: 900 },
    // The morning's dose was gone from the bottle by the time it was counted.
    { date: "2026-11-10", createdAt: 400 },
    { date: "2026-11-10", createdAt: 600 },
    { date: "2026-11-11", createdAt: 100 },
  ];
  expect(dosesSince(entry, doses)).toBe(2);
  expect(dosesSince(entry, [])).toBe(0);
});

test("an as-needed supply is low at the doses left that were asked for, and out with no dose left", () => {
  // Ten counted at half a tablet a dose, warning at three doses left.
  const status = (dosesSince: number, fields: Partial<Supplied> = {}) =>
    supplyStatus(asNeeded(fields), counted(10, "2026-11-01", dosesSince), "2026-12-25");
  expect(status(0)).toEqual({ runsOutOn: null, left: 10, doses: 20, low: false, out: false, renew: false });
  expect(status(16)).toMatchObject({ left: 2, doses: 4, low: false, out: false });
  expect(status(17)).toMatchObject({ left: 1.5, doses: 3, low: true, out: false });
  expect(status(20)).toMatchObject({ left: 0, doses: 0, low: true, out: true });
  // Only whole doses count: less than one usual dose is none to give.
  expect(status(0, { amountPerDose: 4 })).toMatchObject({ left: 10, doses: 2, low: true, out: false });
  expect(status(2, { amountPerDose: 4 })).toMatchObject({ left: 2, doses: 0, low: true, out: true });
  expect(status(0, { amountPerDose: 0.3 })).toMatchObject({ doses: 33 });
  // No number of doses entered: it is counted, and nothing warns.
  expect(status(20, { supplyWarnDoses: null })).toMatchObject({ left: 0, low: false, out: true });
  expect(status(0, { refillsRemaining: 0 })).toMatchObject({ renew: true });
  // The days of warning belong to a schedule, which it does not have.
  expect(status(0, { supplyWarnDays: 365 })).toMatchObject({ low: false });
});

test("an as-needed supply has no status without a count, once ended, or for a pet that has died", () => {
  expect(supplyStatus(asNeeded(), null, "2026-12-25")).toBeNull();
  expect(supplyStatus(asNeeded({ amountPerDose: null }), counted(10), "2026-12-25")).toBeNull();
  expect(supplyStatus(asNeeded({ endDate: "2026-12-01" }), counted(10), "2026-12-25")).toBeNull();
  expect(supplyStatus(asNeeded(), counted(10), "2026-12-25", "2026-12-20")).toBeNull();
});
