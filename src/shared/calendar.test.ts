import { expect, test } from "bun:test";
import { appointmentInput, calendarEvents, givenDoses, type CalendarData } from "./calendar";

const appointment = (fields: object = {}) => ({
  date: "2026-12-08",
  time: "14:30",
  vetId: null,
  reason: "Dental check",
  notes: "",
  ...fields,
});
const issue = (input: object) => {
  const result = appointmentInput.safeParse(input);
  return result.success ? null : `${result.error.issues[0]!.path.join(".")}: ${result.error.issues[0]!.message}`;
};

test("an appointment needs a real date, past or future, and nothing else", () => {
  expect(appointmentInput.parse(appointment())).toEqual({
    date: "2026-12-08",
    time: "14:30",
    vetId: null,
    reason: "Dental check",
    notes: null,
  });
  expect(issue(appointment({ date: "2999-01-01" }))).toBeNull();
  expect(issue(appointment({ date: "2001-01-01" }))).toBeNull();
  expect(issue(appointment({ date: "2026-02-30" }))).toBe("date: Use a valid date");
  expect(issue(appointment({ date: "" }))).toBe("date: Use a valid date");
  expect(appointmentInput.parse(appointment({ time: "", reason: "  " }))).toMatchObject({ time: null, reason: null });
  expect(appointmentInput.parse(appointment({ time: null, reason: null }))).toMatchObject({ time: null });
  expect(appointmentInput.parse(appointment({ reason: "  Booster " })).reason).toBe("Booster");
});

test("an appointment's time is HH:MM on the 24-hour clock", () => {
  for (const time of ["00:00", "09:05", "23:59"]) expect(issue(appointment({ time }))).toBeNull();
  for (const time of ["24:00", "9:05", "12:60", "2pm", "14:30:00"]) {
    expect(issue(appointment({ time }))).toBe("time: Use a valid time");
  }
});

test("an appointment's text has limits and its vet is an id or nothing", () => {
  expect(issue(appointment({ reason: "x".repeat(201) }))).toStartWith("reason:");
  expect(issue(appointment({ notes: "x".repeat(2001) }))).toStartWith("notes:");
  expect(issue(appointment({ vetId: 3 }))).toBeNull();
  expect(issue(appointment({ vetId: "3" }))).toStartWith("vetId:");
});

const TODAY = "2026-11-26";
const MISO = { id: 1, name: "Miso", chartColor: "#a855f7", deceasedOn: null };
const BISCUIT = { id: 2, name: "Biscuit", chartColor: "#60a5fa", deceasedOn: null };
const booked = (id: number, petId: number, date: string, time: string | null = null, reason: string | null = null) => ({
  id,
  petId,
  date,
  time,
  vetId: null,
  reason,
  notes: null,
});
/** A course as the calendar gets it; `repeat` makes it one given every so many months. */
const course = (id: number, petId: number, drug: string, endDate: string | null, repeat: object = {}) => ({
  id,
  petId,
  drug,
  startDate: "2026-01-31",
  endDate,
  repeatEvery: null,
  repeatUnit: null,
  lastDose: null,
  dosesPerDay: null,
  doseDates: [] as string[],
  amountPerDose: null,
  refillsRemaining: null,
  supplyWarnDays: null,
  supplyWarnAmount: null,
  asNeeded: false,
  supply: null,
  ...repeat,
});
const monthly = (lastDose: string | null, fields: object = {}) => ({
  repeatEvery: 1,
  repeatUnit: "month" as const,
  lastDose,
  ...fields,
});
const data = (fields: Partial<CalendarData>): CalendarData => ({
  pets: [MISO, BISCUIT],
  vaccinations: [],
  medications: [],
  appointments: [],
  ...fields,
});
const summary = (d: CalendarData, today = TODAY) =>
  calendarEvents(d, today).map((e) => `${e.date} ${e.pet.name} ${e.title} ${e.status}`);

test("a vaccine is on the calendar on its latest dose's due date only", () => {
  const events = calendarEvents(
    data({
      vaccinations: [
        // Superseded by the 2026 dose, however overdue its own due date.
        { id: 1, petId: 1, vaccine: "Rabies", dateGiven: "2023-12-01", dueDate: "2024-12-01" },
        { id: 2, petId: 1, vaccine: "rabies ", dateGiven: "2026-01-10", dueDate: "2027-01-10" },
        // The latest dose has no due date: nothing to show.
        { id: 3, petId: 1, vaccine: "FeLV", dateGiven: "2024-05-01", dueDate: "2025-05-01" },
        { id: 4, petId: 1, vaccine: "FeLV", dateGiven: "2025-05-01", dueDate: null },
        { id: 5, petId: 2, vaccine: "DHPP", dateGiven: "2025-11-01", dueDate: "2026-11-01" },
      ],
    }),
    TODAY,
  );
  expect(events.map(({ key, kind, date, time, title, status }) => ({ key, kind, date, time, title, status }))).toEqual([
    { key: "vaccine-5", kind: "vaccine", date: "2026-11-01", time: null, title: "DHPP due", status: "overdue" },
    { key: "vaccine-2", kind: "vaccine", date: "2027-01-10", time: null, title: "rabies  due", status: "upcoming" },
  ]);
  expect(events.map((e) => e.pet)).toEqual([BISCUIT, MISO]);
});

test("a course is on the calendar on its last day, and an appointment on its own", () => {
  const visit = booked(7, 2, "2026-12-08", "14:30", "Dental check");
  const events = calendarEvents(
    data({
      medications: [
        course(1, 1, "Amoxicillin", "2026-12-03"),
        // Ongoing: no last day.
        course(2, 1, "Methimazole", null),
      ],
      appointments: [visit, booked(8, 1, "2026-12-08")],
    }),
    TODAY,
  );
  expect(events).toEqual([
    {
      kind: "medication",
      key: "medication-1",
      date: "2026-12-03",
      time: null,
      pet: MISO,
      title: "Amoxicillin: last day",
      status: "upcoming",
    },
    {
      kind: "appointment",
      key: "appointment-8",
      date: "2026-12-08",
      time: null,
      pet: MISO,
      title: "Appointment",
      status: "upcoming",
      appointment: booked(8, 1, "2026-12-08"),
    },
    {
      kind: "appointment",
      key: "appointment-7",
      date: "2026-12-08",
      time: "14:30",
      pet: BISCUIT,
      title: "Dental check",
      status: "upcoming",
      appointment: visit,
    },
  ]);
});

test("a repeating medication is on the calendar on its next dose, an interval after the last one given", () => {
  const events = calendarEvents(
    data({
      medications: [
        // 31 Jan + 1 month.
        course(1, 1, "Bravecto", null, monthly("2026-01-31", { startDate: "2025-06-01" })),
        // No dose logged yet: the first is due on the start date.
        course(2, 2, "Milbemax", null, monthly(null, { repeatEvery: 3, startDate: "2026-12-01" })),
        // The next dose would fall after the course's last day: only the last day shows.
        course(3, 2, "Apoquel", "2026-12-05", monthly("2026-11-20", { repeatEvery: 3, repeatUnit: "week" })),
        // A dose missed on a course that has since ended is history.
        course(4, 2, "Drontal", "2026-11-01", monthly("2026-08-01", { repeatEvery: 2 })),
      ],
    }),
    TODAY,
  );
  expect(events.map(({ key, kind, date, time, title, status }) => ({ key, kind, date, time, title, status }))).toEqual([
    { key: "dose-1", kind: "dose", date: "2026-02-28", time: null, title: "Bravecto due", status: "overdue" },
    { key: "dose-4", kind: "dose", date: "2026-10-01", time: null, title: "Drontal due", status: "past" },
    {
      key: "medication-4",
      kind: "medication",
      date: "2026-11-01",
      time: null,
      title: "Drontal: last day",
      status: "past",
    },
    { key: "dose-2", kind: "dose", date: "2026-12-01", time: null, title: "Milbemax due", status: "upcoming" },
    {
      key: "medication-3",
      kind: "medication",
      date: "2026-12-05",
      time: null,
      title: "Apoquel: last day",
      status: "upcoming",
    },
  ]);
});

test("a course with doses per day is on the calendar on the next day that still wants a dose", () => {
  const daily = (id: number, drug: string, doseDates: string[], fields: object = {}) =>
    course(id, 1, drug, "2026-11-29", { startDate: "2026-11-20", dosesPerDay: 2, doseDates, ...fields });
  const events = calendarEvents(
    data({
      medications: [
        // One of today's two given: the other is due today.
        daily(1, "Amoxicillin", ["2026-11-25", "2026-11-25", "2026-11-26"]),
        // Both of today's given: tomorrow's are next.
        daily(2, "Clavaseptin", ["2026-11-26", "2026-11-26"]),
        // Nothing logged since the 23rd: late since the 24th.
        daily(3, "Doxycycline", ["2026-11-23", "2026-11-23"]),
        // One of the 24th's three given and nothing since: that day is still short.
        daily(6, "Gabapentin", ["2026-11-24"], { dosesPerDay: 3 }),
        // Every dose of the course's last day given: only the last day shows.
        daily(4, "Metronidazole", ["2026-11-29", "2026-11-29"]),
        // A dose missed on a course that has since ended is history.
        daily(5, "Cefalexin", [], { endDate: "2026-11-24" }),
      ],
    }),
    TODAY,
  );
  expect(
    events.filter((e) => e.kind === "dose").map(({ key, date, title, status }) => [key, date, title, status]),
  ).toEqual([
    ["dose-5", "2026-11-20", "Cefalexin due", "past"],
    ["dose-3", "2026-11-24", "Doxycycline due", "overdue"],
    ["dose-6", "2026-11-24", "Gabapentin due (1 of 3 given)", "overdue"],
    ["dose-1", "2026-11-26", "Amoxicillin due (1 of 2 given)", "today"],
    ["dose-2", "2026-11-27", "Clavaseptin due", "upcoming"],
  ]);
  expect(events.filter((e) => e.kind === "medication")).toHaveLength(6);
});

test("a pet that has passed away has no events, whatever the date of passing", () => {
  const records = {
    vaccinations: [{ id: 1, petId: 1, vaccine: "Rabies", dateGiven: "2026-01-10", dueDate: "2027-01-10" }],
    medications: [course(1, 1, "Amoxicillin", "2026-12-03"), course(2, 1, "Bravecto", null, monthly("2026-11-10"))],
    appointments: [booked(1, 1, "2026-12-08")],
  };
  expect(calendarEvents(data(records), TODAY)).toHaveLength(4);
  for (const deceasedOn of ["2026-11-01", "2027-06-01"]) {
    expect(calendarEvents(data({ ...records, pets: [{ ...MISO, deceasedOn }, BISCUIT] }), TODAY)).toEqual([]);
  }
});

test("statuses follow the given date alone", () => {
  const d = data({
    vaccinations: [{ id: 1, petId: 1, vaccine: "Rabies", dateGiven: "2025-11-26", dueDate: "2026-11-26" }],
    medications: [course(1, 1, "Amoxicillin", "2026-11-26"), course(2, 1, "Bravecto", null, monthly("2026-10-26"))],
    appointments: [booked(1, 1, "2026-11-26", null, "Recheck")],
  });
  // The same rows the day before, on the day and the day after: only the status moves.
  expect(summary(d, "2026-11-25")).toEqual([
    "2026-11-26 Miso Amoxicillin: last day upcoming",
    "2026-11-26 Miso Bravecto due upcoming",
    "2026-11-26 Miso Rabies due upcoming",
    "2026-11-26 Miso Recheck upcoming",
  ]);
  expect(summary(d, "2026-11-26")).toEqual([
    "2026-11-26 Miso Amoxicillin: last day today",
    "2026-11-26 Miso Bravecto due today",
    "2026-11-26 Miso Rabies due today",
    "2026-11-26 Miso Recheck today",
  ]);
  // A vaccine, a dose and a visit left behind want something done; a finished course does not.
  expect(summary(d, "2026-11-27")).toEqual([
    "2026-11-26 Miso Amoxicillin: last day past",
    "2026-11-26 Miso Bravecto due overdue",
    "2026-11-26 Miso Rabies due overdue",
    "2026-11-26 Miso Recheck overdue",
  ]);
  // Far from the server's clock in either direction, the answer is still the caller's.
  expect(summary(d, "1999-01-01").every((line) => line.endsWith("upcoming"))).toBe(true);
  expect(summary(d, "2999-01-01").some((line) => line.endsWith("upcoming"))).toBe(false);
});

test("events are in date order, untimed first, then by time, pet and title", () => {
  const d = data({
    appointments: [
      booked(1, 1, "2026-12-08", "14:30", "Zoomies consult"),
      booked(2, 1, "2026-12-08", "09:00", "Bloods"),
      booked(3, 1, "2026-12-08", null, "Drop off sample"),
      booked(4, 2, "2026-12-08", "09:00", "Booster"),
      booked(5, 2, "2026-12-08", "09:00", "Anal glands"),
      booked(6, 1, "2026-12-01", "17:00", "Nail trim"),
    ],
  });
  expect(calendarEvents(d, TODAY).map((e) => e.title)).toEqual([
    "Nail trim",
    "Drop off sample",
    "Anal glands",
    "Booster",
    "Bloods",
    "Zoomies consult",
  ]);
});

test("a medication's supply is on the calendar the day it runs out, late until a refill or count is recorded", () => {
  // Half a tablet twice a day.
  const supplied = (id: number, drug: string, date: string, quantity: number, fields: object = {}) =>
    course(id, 1, drug, null, {
      dosesPerDay: 2,
      amountPerDose: 0.5,
      supply: { date, quantity, dosesSince: 0 },
      ...fields,
    });
  const events = calendarEvents(
    data({
      pets: [MISO, { ...BISCUIT, deceasedOn: "2026-01-12" }],
      medications: [
        supplied(1, "Methimazole", "2026-11-20", 20),
        supplied(2, "Benazepril", "2026-11-20", 3),
        supplied(3, "Prednisolone", "2026-11-20", 6),
        // Ended, or covered to its last day: nothing runs out.
        supplied(4, "Amoxicillin", "2026-11-01", 10, { endDate: "2026-11-10" }),
        supplied(5, "Gabapentin", "2026-11-20", 20, { endDate: "2026-12-09" }),
        // No count, or no amount per dose: no estimate.
        course(6, 1, "Atenolol", null, { dosesPerDay: 2, amountPerDose: 0.5 }),
        course(7, 1, "Amlodipine", null, {
          dosesPerDay: 2,
          supply: { date: "2026-11-20", quantity: 20, dosesSince: 0 },
        }),
        { ...supplied(8, "Insulin", "2026-11-20", 3), petId: 2 },
      ],
    }),
    TODAY,
  ).filter((e) => e.kind === "supply");
  expect(events.map(({ key, date, title, status, time }) => ({ key, date, title, status, time }))).toEqual([
    { key: "supply-2", date: "2026-11-23", title: "Benazepril runs out", status: "overdue", time: null },
    { key: "supply-3", date: "2026-11-26", title: "Prednisolone runs out", status: "today", time: null },
    { key: "supply-1", date: "2026-12-10", title: "Methimazole runs out", status: "upcoming", time: null },
  ]);
});

test("the doses given are grouped by day and medication, for living pets only", () => {
  const dose = (id: number, medicationId: number, petId: number, drug: string, date: string, time: string | null) => ({
    id,
    medicationId,
    petId,
    drug,
    date,
    time,
    dose: time ? "1/2 pill" : null,
  });
  const given = givenDoses(
    [
      dose(1, 7, 1, "Methimazole", "2026-11-25", "08:00"),
      dose(2, 9, 3, "Prednisolone", "2026-11-25", "09:00"),
      dose(3, 8, 1, "Bravecto", "2026-11-26", null),
      dose(4, 7, 1, "Methimazole", "2026-11-26", "08:05"),
      dose(5, 5, 2, "Apoquel", "2026-11-26", "12:00"),
      dose(6, 7, 1, "Methimazole", "2026-11-26", "19:30"),
    ],
    [MISO, BISCUIT, { id: 3, name: "Pepper", chartColor: "#ec4899", deceasedOn: "2026-11-25" }],
  );
  expect(given.map((g) => [g.key, g.pet.name, g.drug, g.doses.map((d) => d.time)])).toEqual([
    ["given-2026-11-25-7", "Miso", "Methimazole", ["08:00"]],
    ["given-2026-11-26-5", "Biscuit", "Apoquel", ["12:00"]],
    ["given-2026-11-26-8", "Miso", "Bravecto", [null]],
    ["given-2026-11-26-7", "Miso", "Methimazole", ["08:05", "19:30"]],
  ]);
  expect(given[3]!.doses[0]).toEqual({ id: 4, time: "08:05", dose: "1/2 pill" });
});
