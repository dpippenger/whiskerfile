import { expect, test } from "bun:test";
import { hasAlerts, petAlerts } from "./alerts";

const TODAY = "2026-11-18";
const dose = (id: number, vaccine: string, dateGiven: string, dueDate: string | null) => ({
  id,
  vaccine,
  dateGiven,
  dueDate,
});
const repeating = (id: number, drug: string, lastDose: string | null, fields: object = {}) => ({
  id,
  drug,
  startDate: "2025-01-01",
  endDate: null,
  repeatEvery: 3,
  repeatUnit: "month" as const,
  dosesPerDay: null,
  amountPerDose: null,
  refillsRemaining: null,
  supplyWarnDays: null,
  supplyWarnDoses: null,
  asNeeded: false,
  supply: null,
  lastDose,
  doseDates: [] as string[],
  ...fields,
});
const course = (id: number, drug: string, fields: object = {}) =>
  repeating(id, drug, null, {
    startDate: "2026-11-15",
    endDate: "2026-11-24",
    repeatEvery: null,
    repeatUnit: null,
    ...fields,
  });
const latestLab = {
  id: 7,
  date: "2026-11-06",
  flagged: [{ code: "CREA", name: "Creatinine", valueText: "2.9", unit: "mg/dL", flag: "high" as const }],
};

test("overdue vaccines come before those due soon, and superseded or distant doses stay quiet", () => {
  const { due, lab } = petAlerts(
    {
      deceasedOn: null,
      vaccinations: [
        dose(1, "FeLV", "2025-12-01", "2026-12-01"), // due soon
        dose(2, "rabies", "2025-11-01", "2028-11-01"), // not due for years
        dose(3, "Rabies", "2023-11-01", "2024-11-01"), // superseded by the dose above
        dose(4, "FVRCP", "2025-10-14", "2026-10-14"), // overdue
      ],
      medications: [],
      latestLab,
    },
    TODAY,
  );
  expect(due.map((d) => [d.dose.id, d.status])).toEqual([
    [4, "overdue"],
    [1, "due-soon"],
  ]);
  expect(lab).toBe(latestLab);
});

test("repeating medications whose next dose is overdue or near are listed, overdue first", () => {
  const { doses } = petAlerts(
    {
      deceasedOn: null,
      vaccinations: [],
      medications: [
        repeating(1, "Advocate", "2026-09-01"), // due 1 Dec: soon
        repeating(2, "Bravecto", "2026-08-01"), // due 1 Nov: overdue
        repeating(3, "Milbemax", "2026-10-01"), // due 1 Jan: more than 30 days away
        repeating(4, "Drontal", "2026-05-01", { endDate: "2026-10-01" }), // the course has ended
      ],
      latestLab: null,
    },
    TODAY,
  );
  expect(doses.map((d) => [d.medication.drug, d.dueDate, d.status])).toEqual([
    ["Bravecto", "2026-11-01", "overdue"],
    ["Advocate", "2026-12-01", "due-soon"],
  ]);
});

test("medications being given today show how far their course is, today's doses and the doses missed", () => {
  const { courses, doses } = petAlerts(
    {
      deceasedOn: null,
      vaccinations: [],
      medications: [
        // Day 4 of 10: one given today, one missed on the 16th.
        course(1, "Amoxicillin", {
          dosesPerDay: 2,
          doseDates: ["2026-11-15", "2026-11-15", "2026-11-16", "2026-11-17", "2026-11-17", "2026-11-18"],
        }),
        course(2, "Gabapentin"), // an end date only: just the day count
        course(3, "Prednisolone", { endDate: null, dosesPerDay: 1 }), // no end date: just today's dose
        course(4, "Metacam", { startDate: "2026-11-19", endDate: "2026-11-23" }), // not started
        course(5, "Cefalexin", { startDate: "2026-11-01", endDate: "2026-11-17", dosesPerDay: 2 }), // ended
        repeating(6, "Milbemax", "2026-10-01"), // neither an end date nor doses per day
        repeating(7, "Bravecto", "2026-08-01", { endDate: "2027-01-01" }), // repeats: due, not a course
      ],
      latestLab: null,
    },
    TODAY,
  );
  expect(courses.map(({ medication, progress, doses, missed }) => [medication.drug, progress, doses, missed])).toEqual([
    ["Amoxicillin", { day: 4, days: 10 }, { given: 1, perDay: 2 }, 1],
    ["Gabapentin", { day: 4, days: 10 }, null, 0],
    ["Prednisolone", null, { given: 0, perDay: 1 }, 0],
  ]);
  // A course is not a repeating medication: nothing about it is "due", and what repeats is not a course.
  expect(doses.map((d) => d.medication.drug)).toEqual(["Bravecto"]);
});

/** One tablet a day, counted on Nov 10 (today is the 18th), with a week's warning. */
const supplied = (id: number, drug: string, quantity: number, fields: object = {}) =>
  course(id, drug, {
    startDate: "2026-01-01",
    endDate: null,
    dosesPerDay: 2,
    amountPerDose: 0.5,
    supplyWarnDays: 7,
    supply: { date: "2026-11-10", quantity, dosesSince: 0 },
    ...fields,
  });

const asNeeded = (id: number, drug: string, dosesSince: number) =>
  repeating(id, drug, null, {
    repeatEvery: null,
    repeatUnit: null,
    asNeeded: true,
    amountPerDose: 1,
    supplyWarnDoses: 3,
    supply: { date: "2026-11-01", quantity: 10, dosesSince },
  });

test("medications whose supply is low or has run out are listed, those that have run out first", () => {
  const { supplies } = petAlerts(
    {
      deceasedOn: null,
      vaccinations: [],
      medications: [
        supplied(1, "Methimazole", 12, { refillsRemaining: 0 }), // runs out Nov 22
        supplied(2, "Benazepril", 5), // ran out Nov 15
        supplied(3, "Prednisolone", 16), // runs out Nov 26: more than a week away
        supplied(4, "Atenolol", 12, { supplyWarnDays: null }), // no warning asked for
        supplied(5, "Amoxicillin", 5, { endDate: "2026-11-12" }), // the course has ended
        course(6, "Gabapentin", { dosesPerDay: 2 }), // no supply tracked
        // Given as needed: ten counted and eight doses logged since leave two doses, within the three asked for.
        asNeeded(7, "Trazodone", 8),
        asNeeded(8, "Zylkene", 2), // eight left
      ],
      latestLab: null,
    },
    TODAY,
  );
  expect(supplies.map(({ medication, ...status }) => [medication.drug, status])).toEqual([
    ["Benazepril", { runsOutOn: "2026-11-15", low: true, out: true, renew: false }],
    ["Methimazole", { runsOutOn: "2026-11-22", low: true, out: false, renew: true }],
    ["Trazodone", { runsOutOn: null, left: 2, doses: 2, low: true, out: false, renew: false }],
  ]);
});

test("a latest report with nothing out of range raises no lab alert", () => {
  expect(
    petAlerts({ deceasedOn: null, vaccinations: [], medications: [], latestLab: { ...latestLab, flagged: [] } }, TODAY),
  ).toEqual({
    due: [],
    doses: [],
    courses: [],
    supplies: [],
    lab: null,
  });
  expect(petAlerts({ deceasedOn: null, vaccinations: [], medications: [], latestLab: null }, TODAY).lab).toBeNull();
});

test("a pet that has passed away raises no alerts", () => {
  expect(
    petAlerts(
      {
        deceasedOn: "2026-01-12",
        vaccinations: [dose(1, "FVRCP", "2020-06-01", "2021-06-01")],
        medications: [
          repeating(1, "Bravecto", "2025-01-01"),
          course(2, "Amoxicillin", { dosesPerDay: 2 }),
          supplied(3, "Methimazole", 2),
        ],
        latestLab,
      },
      TODAY,
    ),
  ).toEqual({ due: [], doses: [], courses: [], supplies: [], lab: null });
});

test("a pet has alerts for each kind of warning, and not for a course that only counts its days", () => {
  const TODAY_TWICE = [TODAY, TODAY];
  const cases: [string, object, boolean][] = [
    ["nothing recorded", {}, false],
    ["a vaccine overdue", { vaccinations: [dose(1, "FVRCP", "2025-10-14", "2026-10-14")] }, true],
    ["a repeating dose due", { medications: [repeating(1, "Bravecto", "2026-08-01")] }, true],
    // Today's doses are given, so only the supply warns.
    ["a supply running low", { medications: [supplied(1, "Methimazole", 12, { doseDates: TODAY_TWICE })] }, true],
    ["a flagged lab result", { latestLab }, true],
    [
      "a course with a dose missed",
      {
        medications: [
          course(1, "Amoxicillin", {
            dosesPerDay: 2,
            doseDates: ["2026-11-15", "2026-11-15", "2026-11-16", "2026-11-17", "2026-11-17", ...TODAY_TWICE],
          }),
        ],
      },
      true,
    ],
    [
      "a course with a dose still to give today",
      { medications: [course(1, "Prednisolone", { startDate: TODAY, dosesPerDay: 2, doseDates: [TODAY] })] },
      true,
    ],
    ["a course that only counts its days", { medications: [course(1, "Gabapentin")] }, false],
    [
      "a course whose doses today are all given",
      { medications: [course(1, "Prednisolone", { startDate: TODAY, dosesPerDay: 2, doseDates: TODAY_TWICE })] },
      false,
    ],
  ];
  for (const [name, records, expected] of cases) {
    const pet = { deceasedOn: null, vaccinations: [], medications: [], latestLab: null, ...records };
    expect([name, hasAlerts(petAlerts(pet, TODAY))]).toEqual([name, expected]);
  }
});
