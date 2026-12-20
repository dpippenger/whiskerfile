import { expect, test } from "bun:test";
import { conflictMessage, doseConflicts, minutesApart, ruleLabel, type OtherDose } from "./interactions";

const gabapentin = { medicationId: 2, drug: "Gabapentin", hoursApart: 6 };
const meloxicam = { medicationId: 3, drug: "Meloxicam", hoursApart: null };
const dose = (medicationId: number, date: string, time: string | null, author = "Alex"): OtherDose => ({
  medicationId,
  date,
  time,
  author,
});

test("doses are so many minutes apart by the clock, in either order and across midnight", () => {
  const morning = { date: "2026-11-26", time: "08:10" };
  expect(minutesApart(morning, { date: "2026-11-26", time: "14:10" })).toBe(360);
  expect(minutesApart({ date: "2026-11-26", time: "14:10" }, morning)).toBe(360);
  expect(minutesApart(morning, morning)).toBe(0);
  expect(minutesApart({ date: "2026-11-25", time: "23:30" }, { date: "2026-11-26", time: "00:15" })).toBe(45);
  expect(minutesApart({ date: "2026-12-31", time: "22:00" }, { date: "2027-01-01", time: "02:00" })).toBe(240);
});

test("a dose with no time could have been given at any minute of its day", () => {
  const untimed = { date: "2026-11-25", time: null };
  expect(minutesApart(untimed, { date: "2026-11-25", time: "09:00" })).toBe(0);
  // From the last minute of the 25th to 02:00 on the 26th.
  expect(minutesApart(untimed, { date: "2026-11-26", time: "02:00" })).toBe(121);
  expect(minutesApart({ date: "2026-11-27", time: "00:30" }, untimed)).toBe(1471);
  expect(minutesApart(untimed, untimed)).toBe(0);
  expect(minutesApart(untimed, { date: "2026-11-26", time: null })).toBe(1);
});

test("a rule in hours is broken by a dose closer than that, before or after, and not by one exactly that far", () => {
  const at = { date: "2026-11-26", time: "12:00" };
  const conflicts = (...doses: OtherDose[]) => doseConflicts(at, [gabapentin], doses);
  expect(conflicts(dose(2, "2026-11-26", "06:01"))).toEqual([
    { ...gabapentin, dose: { date: "2026-11-26", time: "06:01", author: "Alex" } },
  ]);
  expect(conflicts(dose(2, "2026-11-26", "17:59"))).toHaveLength(1);
  expect(conflicts(dose(2, "2026-11-26", "06:00"))).toEqual([]);
  expect(conflicts(dose(2, "2026-11-26", "18:00"))).toEqual([]);
  // Another medication's doses, and no doses at all, break nothing.
  expect(conflicts(dose(9, "2026-11-26", "12:00"))).toEqual([]);
  expect(conflicts()).toEqual([]);
  // A dose with no time warns unless its whole day is far enough away.
  expect(conflicts(dose(2, "2026-11-25", null))).toEqual([]);
  expect(conflicts(dose(2, "2026-11-26", null))).toHaveLength(1);
  expect(
    doseConflicts({ date: "2026-11-26", time: "03:00" }, [gabapentin], [dose(2, "2026-11-25", null)]),
  ).toHaveLength(1);
});

test("a broken rule names the nearest dose that breaks it, once", () => {
  const found = doseConflicts(
    { date: "2026-11-26", time: "12:00" },
    [gabapentin],
    [dose(2, "2026-11-26", "07:00", "Alex"), dose(2, "2026-11-26", "10:30", "Sam"), dose(2, "2026-11-25", "08:00")],
  );
  expect(found).toEqual([{ ...gabapentin, dose: { date: "2026-11-26", time: "10:30", author: "Sam" } }]);
});

test("a never-together rule is broken by a dose the same day, whatever the hour, and by no other day's", () => {
  const conflicts = (time: string | null, ...doses: OtherDose[]) =>
    doseConflicts({ date: "2026-11-26", time }, [meloxicam], doses);
  expect(conflicts("23:00", dose(3, "2026-11-26", "00:05"))).toHaveLength(1);
  expect(conflicts(null, dose(3, "2026-11-26", null))).toHaveLength(1);
  expect(conflicts("00:10", dose(3, "2026-11-25", "23:50"))).toEqual([]);
  // The same day's dose is the one named, though yesterday's was nearer.
  expect(conflicts("00:10", dose(3, "2026-11-25", "23:50", "Sam"), dose(3, "2026-11-26", "20:00"))).toEqual([
    { ...meloxicam, dose: { date: "2026-11-26", time: "20:00", author: "Alex" } },
  ]);
});

test("each rule is judged on its own medication's doses", () => {
  const found = doseConflicts(
    { date: "2026-11-26", time: "12:00" },
    [gabapentin, meloxicam],
    [dose(2, "2026-11-26", "11:00"), dose(3, "2026-11-26", "08:00", "Sam")],
  );
  expect(found.map((c) => [c.drug, c.dose.author])).toEqual([
    ["Gabapentin", "Alex"],
    ["Meloxicam", "Sam"],
  ]);
});

test("a rule and a warning read as a sentence", () => {
  expect(ruleLabel(gabapentin)).toBe("Keep 6 hours apart from Gabapentin");
  expect(ruleLabel({ drug: "Gabapentin", hoursApart: 1 })).toBe("Keep 1 hour apart from Gabapentin");
  expect(ruleLabel(meloxicam)).toBe("Not to be given with Meloxicam");
  expect(conflictMessage({ ...meloxicam, dose: { date: "2026-11-26", time: null, author: "Sam" } })).toMatch(
    /^Not to be given with Meloxicam, which Sam gave on .*2026\.$/,
  );
  expect(conflictMessage({ ...gabapentin, dose: { date: "2026-11-26", time: "08:10", author: "Alex" } })).toMatch(
    /^Keep 6 hours apart from Gabapentin, which Alex gave on .*2026 at \D*8\D10.*\.$/,
  );
});
