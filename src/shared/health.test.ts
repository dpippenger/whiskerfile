import { expect, test } from "bun:test";
import { addDays } from "./dates";
import {
  conditionInput,
  courseDays,
  courseDoses,
  courseEndDate,
  courseStatus,
  doseDue,
  isActiveCondition,
  isCurrentMedication,
  medicationDoseInput,
  medicationInput,
  medicationState,
  nextDailyDose,
  nextDoseDue,
  repeatLabel,
  vaccinationInput,
  vaccineKey,
  vaccineStatus,
} from "./health";

const today = "2026-11-18";
const dose = (id: number, vaccine: string, dateGiven: string, dueDate: string | null) => ({
  id,
  vaccine,
  dateGiven,
  dueDate,
});

test("dates move by calendar days across months and years", () => {
  expect(addDays("2026-11-18", 30)).toBe("2026-12-18");
  expect(addDays("2026-12-20", 15)).toBe("2027-01-04");
  expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
});

test("vaccine names match across doses whatever the case or spacing, in any script", () => {
  expect(vaccineKey("FVRCP")).toBe(vaccineKey("fvr-cp"));
  expect(vaccineKey("Canine Influenza")).toBe(vaccineKey("canine influenza "));
  expect(vaccineKey("Бешенство")).toBe(vaccineKey("бешенство"));
  expect(vaccineKey("狂犬病")).not.toBe(vaccineKey("猫白血病"));
  expect(vaccineKey("Leucofeligen")).not.toBe(vaccineKey("Leucofeligén"));
  expect(vaccineKey("???")).not.toBe(vaccineKey("!!!"));
  // Two different vaccines in another script each keep their own alert.
  const statuses = vaccineStatus(
    [dose(1, "狂犬病", "2025-01-01", "2026-01-01"), dose(2, "猫白血病", "2026-06-01", "2027-06-01")],
    today,
  );
  expect(statuses.map((s) => [s.dose.id, s.status])).toEqual([
    [1, "overdue"],
    [2, null],
  ]);
});

test("only each vaccine's latest dose can be due, overdue or fine", () => {
  const statuses = vaccineStatus(
    [
      // An old rabies dose long overdue, superseded by a newer one: no alert.
      dose(1, "Rabies", "2023-01-10", "2024-01-10"),
      dose(2, "rabies", "2025-12-01", "2028-12-01"),
      dose(3, "FVRCP", "2025-11-01", "2026-11-01"),
      dose(4, "FeLV", "2025-12-15", addDays(today, 20)),
      dose(5, "Bordetella", "2026-06-01", null),
    ],
    today,
  );
  expect(statuses.map((s) => [s.dose.id, s.status])).toEqual([
    [5, null],
    [4, "due-soon"],
    [3, "overdue"],
    [2, null],
  ]);
});

test("the same day's doses are ordered by entry; the boundaries are inclusive", () => {
  const [only] = vaccineStatus(
    [dose(7, "FVRCP", "2026-01-01", today), dose(6, "FVRCP", "2026-01-01", "2020-01-01")],
    today,
  );
  expect(only).toMatchObject({ dose: { id: 7 }, status: "due-soon" });
  expect(vaccineStatus([dose(1, "x", "2026-01-01", addDays(today, 30))], today)[0]!.status).toBe("due-soon");
  expect(vaccineStatus([dose(1, "x", "2026-01-01", addDays(today, 31))], today)[0]!.status).toBeNull();
});

test("a pet that has died has nothing due and no current medications", () => {
  expect(vaccineStatus([dose(1, "Rabies", "2020-01-01", "2021-01-01")], today, "2022-01-12")[0]!.status).toBeNull();
  expect(isCurrentMedication({ startDate: "2021-06-01", endDate: null }, today, "2022-01-12")).toBe(false);
  // One rule for both: a date of passing counts even when it is after today.
  const future = addDays(today, 10);
  expect(vaccineStatus([dose(1, "Rabies", "2020-01-01", "2021-01-01")], today, future)[0]!.status).toBeNull();
  expect(medicationState({ startDate: "2021-06-01", endDate: null }, today, future)).toBe("past");
});

test("a course is upcoming before it starts and past once it ends", () => {
  expect(medicationState({ startDate: "2026-11-25", endDate: null }, today)).toBe("upcoming");
  expect(medicationState({ startDate: "2026-11-01", endDate: "2026-11-10" }, today)).toBe("past");
  expect(medicationState({ startDate: "2026-11-01", endDate: null }, today)).toBe("current");
  expect(medicationState({ startDate: "2026-11-25", endDate: null }, today, "2026-11-01")).toBe("past");
});

test("medications are current between their start and end dates", () => {
  expect(isCurrentMedication({ startDate: "2026-11-06", endDate: null }, today)).toBe(true);
  expect(isCurrentMedication({ startDate: "2026-11-06", endDate: today }, today)).toBe(true);
  expect(isCurrentMedication({ startDate: "2026-11-06", endDate: "2026-11-17" }, today)).toBe(false);
  expect(isCurrentMedication({ startDate: "2026-11-19", endDate: null }, today)).toBe(false);
});

test("conditions stay active until their resolved date", () => {
  expect(isActiveCondition({ resolvedOn: null }, today)).toBe(true);
  expect(isActiveCondition({ resolvedOn: today }, today)).toBe(false);
});

test("dates already lived through can't be in the future; planned dates can", () => {
  const future = "2999-01-01";
  const vac = vaccinationInput.safeParse({
    vaccine: "Rabies",
    dateGiven: future,
    dueDate: "",
    lot: "",
    vetId: null,
    notes: "",
  });
  expect(vac.error?.issues.map((i) => [i.path.join("."), i.message])).toEqual([
    ["dateGiven", "Can't be in the future"],
  ]);
  const cond = conditionInput.safeParse({ kind: "diagnosis", title: "x", date: future, resolvedOn: future, notes: "" });
  expect(cond.error?.issues.map((i) => i.path.join("."))).toEqual(["date", "resolvedOn"]);
  // A course can be entered ahead of time, and a due date is always a plan.
  expect(
    medicationInput.safeParse({
      drug: "x",
      dose: "",
      frequency: "",
      startDate: future,
      endDate: future,
      reason: "",
      notes: "",
    }).success,
  ).toBe(true);
  expect(
    vaccinationInput.safeParse({
      vaccine: "Rabies",
      dateGiven: "2026-01-01",
      dueDate: future,
      lot: "",
      vetId: null,
      notes: "",
    }).success,
  ).toBe(true);
});

test("inputs reject end dates before their start", () => {
  const paths = (
    schema: { safeParse: (x: unknown) => { error?: { issues: { path: PropertyKey[] }[] } } },
    input: object,
  ) => schema.safeParse(input).error?.issues.map((i) => i.path.join("."));
  expect(
    paths(vaccinationInput, {
      vaccine: "Rabies",
      dateGiven: "2026-01-01",
      dueDate: "2025-01-01",
      lot: "",
      vetId: null,
      notes: "",
    }),
  ).toEqual(["dueDate"]);
  expect(
    paths(medicationInput, {
      drug: "Methimazole",
      dose: "2.5 mg",
      frequency: "Twice daily",
      startDate: "2026-11-06",
      endDate: "2026-11-01",
      reason: "",
      notes: "",
    }),
  ).toEqual(["endDate"]);
  expect(
    paths(conditionInput, { kind: "diagnosis", title: " ", date: "2026-01-01", resolvedOn: "", notes: "" }),
  ).toEqual(["title"]);
  expect(
    paths(conditionInput, {
      kind: "dental",
      title: "Extraction",
      date: "2026-01-10",
      resolvedOn: "2026-01-01",
      notes: "",
    }),
  ).toEqual(["resolvedOn"]);
  expect(
    paths(vaccinationInput, { vaccine: " ", dateGiven: "2026-01-01", dueDate: "", lot: "", vetId: null, notes: "" }),
  ).toEqual(["vaccine"]);
  expect(
    paths(medicationInput, {
      drug: "",
      dose: "",
      frequency: "",
      startDate: "2026-01-01",
      endDate: "",
      reason: "",
      notes: "",
    }),
  ).toEqual(["drug"]);
});

const course = (fields: object = {}) => ({
  drug: "Bravecto",
  dose: "",
  frequency: "",
  startDate: "2026-01-31",
  endDate: "",
  reason: "",
  notes: "",
  ...fields,
});

test("a medication repeats only on the interval that was entered", () => {
  // Sent without an interval, as every medication was before: it doesn't repeat.
  expect(medicationInput.parse(course())).toMatchObject({ repeatEvery: null, repeatUnit: null });
  expect(medicationInput.parse(course({ repeatEvery: null, repeatUnit: null }))).toMatchObject({ repeatEvery: null });
  for (const [repeatEvery, repeatUnit] of [
    [1, "month"],
    [3, "month"],
    [2, "week"],
    [10, "day"],
    [999, "day"],
  ] as const) {
    expect(medicationInput.parse(course({ repeatEvery, repeatUnit }))).toMatchObject({ repeatEvery, repeatUnit });
  }
  const issues = (fields: object) =>
    medicationInput.safeParse(course(fields)).error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  for (const repeatEvery of [0, -1, 1.5, 1000, "3", Number.NaN]) {
    expect(issues({ repeatEvery, repeatUnit: "month" })).toEqual(["repeatEvery: Use a whole number from 1 to 999"]);
  }
  expect(issues({ repeatEvery: 1, repeatUnit: "year" })?.[0]).toStartWith("repeatUnit:");
  // Half an interval is not one.
  expect(issues({ repeatEvery: 3, repeatUnit: null })).toEqual([
    "repeatEvery: Enter both a number and days, weeks or months",
  ]);
  expect(issues({ repeatEvery: null, repeatUnit: "month" })).toEqual([
    "repeatEvery: Enter both a number and days, weeks or months",
  ]);
});

test("a dose given has a day that has already come, and optional notes", () => {
  expect(medicationDoseInput.parse({ date: "2026-03-01", notes: "  With dinner " })).toEqual({
    date: "2026-03-01",
    time: null,
    notes: "With dinner",
    override: false,
  });
  expect(medicationDoseInput.parse({ date: "2026-03-01", time: "08:05", notes: "" }).time).toBe("08:05");
  expect(medicationDoseInput.parse({ date: "2026-03-01", time: "", notes: "" }).time).toBeNull();
  expect(medicationDoseInput.parse({ date: "2026-03-01", notes: null }).notes).toBeNull();
  const issue = (input: object) => medicationDoseInput.safeParse(input).error?.issues[0]?.message;
  expect(issue({ date: "2026-02-30", notes: "" })).toBe("Use a valid date");
  expect(issue({ date: "2026-03-01", time: "24:00", notes: "" })).toBe("Use a valid time");
  expect(issue({ date: "2026-03-01", time: "8:05", notes: "" })).toBe("Use a valid time");
  expect(issue({ date: addDays(new Date().toISOString().slice(0, 10), 2), notes: "" })).toBe("Can't be in the future");
  expect(issue({ date: "2026-03-01", notes: "x".repeat(2001) })).toBeDefined();
});

test("an interval reads as typed", () => {
  expect(repeatLabel(1, "month")).toBe("Every month");
  expect(repeatLabel(3, "month")).toBe("Every 3 months");
  expect(repeatLabel(2, "week")).toBe("Every 2 weeks");
  expect(repeatLabel(1, "day")).toBe("Every day");
});

const monthly = { startDate: "2026-01-31", endDate: null, repeatEvery: 1, repeatUnit: "month" as const };

test("the next dose is one interval after the last dose given", () => {
  // Until a dose is logged, the first is due on the start date.
  expect(nextDoseDue(monthly, null)).toBe("2026-01-31");
  // 31 Jan + 1 month, then on from whichever day the dose was really given.
  expect(nextDoseDue(monthly, "2026-01-31")).toBe("2026-02-28");
  expect(nextDoseDue(monthly, "2026-02-28")).toBe("2026-03-28");
  expect(nextDoseDue(monthly, "2026-03-04")).toBe("2026-04-04");
  expect(nextDoseDue({ ...monthly, repeatEvery: 3 }, "2026-11-30")).toBe("2027-02-28");
  expect(nextDoseDue({ ...monthly, repeatEvery: 2, repeatUnit: "week" }, "2026-12-25")).toBe("2027-01-08");
  expect(nextDoseDue({ ...monthly, repeatEvery: 10, repeatUnit: "day" }, "2026-02-20")).toBe("2026-03-02");
});

test("a medication with no interval, or whose course ends first, has no next dose", () => {
  expect(nextDoseDue({ ...monthly, repeatEvery: null, repeatUnit: null }, "2026-03-01")).toBeNull();
  expect(nextDoseDue({ ...monthly, repeatEvery: null, repeatUnit: null }, null)).toBeNull();
  // The last day of the course still counts.
  expect(nextDoseDue({ ...monthly, endDate: "2026-04-01" }, "2026-03-01")).toBe("2026-04-01");
  expect(nextDoseDue({ ...monthly, endDate: "2026-03-31" }, "2026-03-01")).toBeNull();
});

test("a next dose is overdue or due soon by the rule vaccines follow", () => {
  const due = (lastDose: string | null, m: object = {}, deceasedOn: string | null = null) =>
    doseDue({ ...monthly, repeatEvery: 3, ...m }, lastDose, today, deceasedOn);
  // today is 2026-11-18
  expect(due("2026-08-17")).toEqual({ dueDate: "2026-11-17", status: "overdue" });
  expect(due("2026-08-18")).toEqual({ dueDate: "2026-11-18", status: "due-soon" });
  expect(due("2026-09-18")).toEqual({ dueDate: "2026-12-18", status: "due-soon" });
  expect(due("2026-09-19")).toEqual({ dueDate: "2026-12-19", status: null });
  expect(due(null)).toEqual({ dueDate: "2026-01-31", status: "overdue" });
  // A course not yet started is due on its first day.
  expect(due(null, { startDate: "2026-12-01" })).toEqual({ dueDate: "2026-12-01", status: "due-soon" });
  // Nothing is due without an interval, after the course has ended, or for a pet that has passed away.
  expect(due("2026-08-17", { repeatEvery: null, repeatUnit: null })).toBeNull();
  expect(due("2026-08-01", { endDate: "2026-11-17" })).toBeNull();
  expect(due("2026-08-01", { endDate: "2026-11-18" })).toEqual({ dueDate: "2026-11-01", status: "overdue" });
  expect(due("2026-08-17", {}, "2026-11-01")).toBeNull();
  expect(due("2026-08-17", {}, "2027-06-01")).toBeNull();
});

test("doses per day is a whole number the household enters, and never goes with a repeat interval", () => {
  const input = (fields: object) => ({
    drug: "Amoxicillin",
    dose: "",
    frequency: "",
    startDate: "2026-11-20",
    endDate: "2026-11-29",
    reason: "",
    notes: "",
    ...fields,
  });
  // A body from before doses per day existed has none.
  expect(medicationInput.parse(input({}))).toMatchObject({ dosesPerDay: null });
  for (const dosesPerDay of [1, 2, 24]) {
    expect(medicationInput.parse(input({ dosesPerDay }))).toMatchObject({ dosesPerDay });
  }
  const issues = (fields: object) =>
    medicationInput.safeParse(input(fields)).error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  for (const dosesPerDay of [0, -1, 1.5, 25, "2", Number.NaN]) {
    expect(issues({ dosesPerDay })).toEqual(["dosesPerDay: Use a whole number from 1 to 24"]);
  }
  expect(issues({ dosesPerDay: 2, repeatEvery: 1, repeatUnit: "month" })).toEqual([
    "dosesPerDay: Leave empty for a medication that repeats on an interval",
  ]);
});

test("a course's length counts its first and last day, and a length gives the last day", () => {
  expect(courseDays("2026-11-20", "2026-11-29")).toBe(10);
  expect(courseDays("2026-11-20", "2026-11-20")).toBe(1);
  expect(courseEndDate("2026-11-20", 10)).toBe("2026-11-29");
  expect(courseEndDate("2026-11-20", 1)).toBe("2026-11-20");
  expect(courseEndDate("2026-12-25", 14)).toBe("2027-01-07");
  for (const days of [1, 7, 28, 365]) expect(courseDays("2024-02-20", courseEndDate("2024-02-20", days))).toBe(days);
});

// Ten days, twice a day, from the 20th to the 29th.
test("a medication given as needed has no doses per day and no interval, and warns at a number of doses", () => {
  const input = (fields: object) => ({
    drug: "Trazodone",
    dose: "",
    frequency: "",
    startDate: "2026-11-20",
    endDate: "",
    reason: "",
    notes: "",
    ...fields,
  });
  const issues = (fields: object) =>
    medicationInput.safeParse(input(fields)).error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  // A body from before it existed is not as needed, and has no doses to warn at.
  expect(medicationInput.parse(input({}))).toMatchObject({ asNeeded: false, supplyWarnDoses: null });
  expect(medicationInput.parse(input({ asNeeded: true, amountPerDose: 0.25, supplyWarnDoses: 10 }))).toMatchObject({
    asNeeded: true,
    supplyWarnDoses: 10,
  });
  const exclusive = ["asNeeded: A medication given as needed has no doses per day and no interval"];
  expect(issues({ asNeeded: true, dosesPerDay: 2 })).toEqual(exclusive);
  expect(issues({ asNeeded: true, repeatEvery: 1, repeatUnit: "month" })).toEqual(exclusive);
  for (const supplyWarnDoses of [0, -1, 1.5, 10_000, "2"]) {
    expect(issues({ amountPerDose: 1, supplyWarnDoses })).toEqual([
      "supplyWarnDoses: Use a whole number of doses from 1 to 9999",
    ]);
  }
  // Doses are counted in usual doses, so there must be one.
  expect(issues({ asNeeded: true, supplyWarnDoses: 10 })).toEqual([
    "amountPerDose: Enter the usual dose, which the supply is counted by",
  ]);
});

test("a new medication can carry what is on hand, as a quantity and the day it was counted", () => {
  const input = (supply: unknown) => ({
    drug: "Trazodone",
    dose: "",
    frequency: "",
    startDate: "2026-11-20",
    endDate: "",
    reason: "",
    notes: "",
    amountPerDose: 0.5,
    supply,
  });
  const issues = (supply: unknown) =>
    medicationInput.safeParse(input(supply)).error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  expect(medicationInput.parse(input(undefined)).supply).toBeUndefined();
  expect(medicationInput.parse(input({ date: "2026-11-20", quantity: 12.5 })).supply).toEqual({
    date: "2026-11-20",
    quantity: 12.5,
  });
  expect(issues({ date: "2026-11-20", quantity: -1 })).toEqual([
    "supply.quantity: Use a number from 0, with up to 3 decimals",
  ]);
  expect(issues({ date: "2999-01-01", quantity: 1 })).toEqual(["supply.date: Can't be in the future"]);
  // A quantity is counted down by the usual dose, so there must be one.
  expect(
    medicationInput
      .safeParse({ ...input({ date: "2026-11-20", quantity: 12 }), amountPerDose: null })
      .error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
  ).toEqual(["amountPerDose: Enter the usual dose, which the supply is counted by"]);
});

const antibiotic = { startDate: "2026-11-20", endDate: "2026-11-29", dosesPerDay: 2 };
const twice = (...days: string[]) => days.flatMap((day) => [day, day]);

test("a running course says which day it is on, today's doses and the doses missed before today", () => {
  const given = [...twice("2026-11-20", "2026-11-21"), "2026-11-22", "2026-11-23"];
  // Day 4: one of two given today; one missed on the 22nd.
  expect(courseStatus(antibiotic, given, "2026-11-23")).toEqual({
    progress: { day: 4, days: 10 },
    doses: { given: 1, perDay: 2 },
    missed: 1,
  });
  // The first day has nothing behind it to miss; the last day is still the course.
  expect(courseStatus(antibiotic, [], "2026-11-20")).toEqual({
    progress: { day: 1, days: 10 },
    doses: { given: 0, perDay: 2 },
    missed: 0,
  });
  expect(courseStatus(antibiotic, given, "2026-11-29")).toMatchObject({ progress: { day: 10, days: 10 }, missed: 12 });
  // A third dose on one day doesn't make up for a day with none.
  expect(courseStatus(antibiotic, ["2026-11-20", "2026-11-20", "2026-11-20"], "2026-11-22")?.missed).toBe(2);
  // Without doses per day there is only the day count; without an end date only today's doses.
  expect(courseStatus({ ...antibiotic, dosesPerDay: null }, given, "2026-11-23")).toEqual({
    progress: { day: 4, days: 10 },
    doses: null,
    missed: 0,
  });
  expect(courseStatus({ ...antibiotic, endDate: null }, given, "2026-11-23")).toEqual({
    progress: null,
    doses: { given: 1, perDay: 2 },
    missed: 0,
  });
});

test("nothing shows before a course starts, after it ends, for a plain medication or a pet that has passed away", () => {
  expect(courseStatus(antibiotic, [], "2026-11-19")).toBeNull();
  expect(courseStatus(antibiotic, [], "2026-11-30")).toBeNull();
  expect(courseStatus({ startDate: "2026-11-20", endDate: null, dosesPerDay: null }, [], "2026-11-23")).toBeNull();
  for (const deceasedOn of ["2026-11-22", "2027-06-01"]) {
    expect(courseStatus(antibiotic, [], "2026-11-23", deceasedOn)).toBeNull();
    expect(courseDoses(antibiotic, [], "2026-11-29", deceasedOn)).toBeNull();
  }
});

test("a course's summary counts the doses given on its days against the doses expected", () => {
  const given = [...twice("2026-11-20", "2026-11-21", "2026-11-23"), "2026-11-22", "2026-11-29"];
  // Doses logged outside the course's days are not part of it.
  const log = ["2026-11-19", ...given, "2026-11-30"];
  expect(courseDoses(antibiotic, log, "2026-11-29")).toEqual({ given: 8, expected: 20, missed: 12 });
  // Counted through a day inside the course, or its last day when that comes first.
  expect(courseDoses(antibiotic, log, "2026-11-22")).toEqual({ given: 5, expected: 6, missed: 1 });
  expect(courseDoses(antibiotic, log, "2027-01-01")).toEqual({ given: 8, expected: 20, missed: 12 });
  expect(courseDoses(antibiotic, log, "2026-11-19")).toEqual({ given: 0, expected: 0, missed: 0 });
  // Extra doses are counted as given but leave the other days' misses standing.
  expect(courseDoses(antibiotic, ["2026-11-20", "2026-11-20", "2026-11-20"], "2026-11-21")).toEqual({
    given: 3,
    expected: 4,
    missed: 2,
  });
  // Nothing to count against without doses per day or an end date.
  expect(courseDoses({ ...antibiotic, dosesPerDay: null }, log, "2026-11-29")).toBeNull();
  expect(courseDoses({ ...antibiotic, endDate: null }, log, "2026-11-29")).toBeNull();
});

test("the next daily dose is on the last day logged until that day has its doses, then the day after", () => {
  // Until a dose is logged, the first is due on the start date.
  expect(nextDailyDose(antibiotic, [])).toBe("2026-11-20");
  expect(nextDailyDose(antibiotic, ["2026-11-20"])).toBe("2026-11-20");
  expect(nextDailyDose(antibiotic, twice("2026-11-20"))).toBe("2026-11-21");
  // Days skipped before the last dose are missed, not due; the order logged doesn't matter.
  expect(nextDailyDose(antibiotic, ["2026-11-24", "2026-11-20"])).toBe("2026-11-24");
  // A dose logged before the course started doesn't count towards it.
  expect(nextDailyDose(antibiotic, twice("2026-11-18"))).toBe("2026-11-20");
  // The last day still counts; nothing is due after it, or without doses per day.
  expect(nextDailyDose(antibiotic, ["2026-11-29"])).toBe("2026-11-29");
  expect(nextDailyDose(antibiotic, twice("2026-11-29"))).toBeNull();
  expect(nextDailyDose({ ...antibiotic, endDate: null }, twice("2026-11-29"))).toBe("2026-11-30");
  expect(nextDailyDose({ ...antibiotic, dosesPerDay: null }, [])).toBeNull();
});
