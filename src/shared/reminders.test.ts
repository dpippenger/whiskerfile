import { expect, test } from "bun:test";
import { calendarEvents, type CalendarData } from "./calendar";
import { addDays } from "./dates";
import { deviceLabel, digest, dueReminders, LEAD_DAYS, REMINDER_KINDS, reminderPreferencesInput } from "./reminders";

const TODAY = "2026-12-08";
const PETS = [
  { id: 1, name: "Miso", chartColor: "#5e6ad2", deceasedOn: null },
  { id: 2, name: "Zeus", chartColor: "#4cb782", deceasedOn: null },
];
const booked = (id: number, date: string, time: string | null, reason: string | null, petId = 1) => ({
  id,
  petId,
  date,
  time,
  vetId: null,
  reason,
  notes: null,
});

const NO_SUPPLY = {
  amountPerDose: null,
  refillsRemaining: null,
  supplyWarnDays: null,
  supplyWarnAmount: null,
  asNeeded: false,
  supply: null,
};

/** Miso: a vaccine due in a week and a visit today at 14:30. Zeus: a course ending tomorrow, a visit last week. */
const DATA: CalendarData = {
  pets: PETS,
  vaccinations: [{ id: 4, petId: 1, vaccine: "Rabies", dateGiven: "2025-12-15", dueDate: "2026-12-15" }],
  medications: [
    {
      id: 6,
      petId: 2,
      drug: "Amoxicillin",
      startDate: "2026-11-30",
      endDate: "2026-12-09",
      repeatEvery: null,
      repeatUnit: null,
      dosesPerDay: null,
      lastDose: null,
      doseDates: [],
      ...NO_SUPPLY,
    },
  ],
  appointments: [booked(9, TODAY, "14:30", "Thyroid recheck"), booked(3, "2026-12-01", null, "Missed check", 2)],
};
const events = (data = DATA, today = TODAY) => calendarEvents(data, today);
const due = (leadDays: number, mutedKinds: string[] = [], today = TODAY) =>
  dueReminders(events(DATA, today), today, { leadDays, mutedKinds }).map(({ event, stage }) => `${event.key} ${stage}`);

test("an event is due on its day and from the lead time before it", () => {
  expect(due(0)).toEqual(["appointment-9 day"]);
  expect(due(1)).toEqual(["appointment-9 day", "medication-6 ahead"]);
  expect(due(6)).toEqual(["appointment-9 day", "medication-6 ahead"]);
  expect(due(7)).toEqual(["appointment-9 day", "medication-6 ahead", "vaccine-4 ahead"]);
  // On the vaccine's own day it is a `day` reminder, whatever the lead time.
  expect(due(0, [], "2026-12-15")).toEqual(["vaccine-4 day"]);
});

test("nothing is due for an event before today, overdue or not", () => {
  // Zeus's missed visit on Dec 1 is overdue and the course is past: neither is reminded.
  expect(due(30, [], "2026-12-10")).toEqual(["vaccine-4 ahead"]);
  expect(due(30, [], "2026-12-16")).toEqual([]);
});

test("the next dose of a repeating medication is reminded like any other event", () => {
  // Flea drops every month, last given on Nov 12: the next is due Dec 12.
  const flea = {
    id: 8,
    petId: 1,
    drug: "Flea drops",
    startDate: "2026-06-12",
    endDate: null,
    repeatEvery: 1,
    repeatUnit: "month" as const,
    dosesPerDay: null,
    lastDose: "2026-11-12",
    doseDates: [],
    ...NO_SUPPLY,
  };
  const data = { ...DATA, vaccinations: [], appointments: [], medications: [flea] };
  const on = (today: string, mutedKinds: string[] = []) => {
    const due = dueReminders(events(data, today), today, { leadDays: 3, mutedKinds });
    return due.length ? digest(due, today) : null;
  };
  expect(on("2026-12-08")).toBeNull();
  expect(on("2026-12-09")).toEqual({ title: "Miso: Flea drops due", body: "In 3 days", url: "/pets/1/health" });
  expect(on("2026-12-12")).toMatchObject({ body: "Today" });
  // Late doses are the calendar's business; a muted kind is silent.
  expect(on("2026-12-13")).toBeNull();
  expect(on("2026-12-12", ["dose"])).toBeNull();
});

test("the day a medication's supply runs out is reminded like any other event", () => {
  // Half a tablet twice a day, ten tablets counted on Dec 2: the supply runs out on Dec 12.
  const methimazole = {
    id: 5,
    petId: 1,
    drug: "Methimazole",
    startDate: "2026-06-12",
    endDate: null,
    repeatEvery: null,
    repeatUnit: null,
    dosesPerDay: 2,
    lastDose: null,
    doseDates: [],
    amountPerDose: 0.5,
    refillsRemaining: 0,
    supplyWarnDays: null,
    supplyWarnAmount: null,
    asNeeded: false,
    supply: { date: "2026-12-02", quantity: 10, dosesSince: 0 },
  };
  const data = { ...DATA, vaccinations: [], appointments: [], medications: [methimazole] };
  const on = (today: string, mutedKinds: string[] = ["dose"]) => {
    const due = dueReminders(events(data, today), today, { leadDays: 3, mutedKinds });
    return due.length ? digest(due, today) : null;
  };
  expect(on("2026-12-08")).toBeNull();
  // By the person's lead time, whatever days of warning the medication has.
  expect(on("2026-12-09")).toEqual({ title: "Miso: Methimazole runs out", body: "In 3 days", url: "/pets/1/health" });
  expect(on("2026-12-12")).toMatchObject({ body: "Today" });
  expect(on("2026-12-13")).toBeNull();
  expect(on("2026-12-12", ["dose", "supply"])).toBeNull();
});

test("a kind the person turned off is never due", () => {
  expect(due(7, ["appointment"])).toEqual(["medication-6 ahead", "vaccine-4 ahead"]);
  expect(due(7, Object.keys(REMINDER_KINDS))).toEqual([]);
  // A kind that no longer exists is ignored.
  expect(due(0, ["retired-kind"])).toEqual(["appointment-9 day"]);
});

test("the window is exact for every lead time", () => {
  for (const leadDays of LEAD_DAYS) {
    for (const offset of [-1, 0, 1, leadDays, leadDays + 1]) {
      const data = { ...DATA, medications: [], vaccinations: [], appointments: [booked(1, TODAY, null, null)] };
      const today = addDays(TODAY, -offset);
      const stages = dueReminders(events(data, today), today, { leadDays, mutedKinds: [] }).map((r) => r.stage);
      const expected = offset === 0 ? "day" : offset > 0 && offset <= leadDays ? "ahead" : "";
      expect(stages.join()).toBe(expected);
    }
  }
});

test("preferences take a listed lead time and known kinds only", () => {
  const ok = (input: object) => reminderPreferencesInput.safeParse(input).success;
  for (const leadDays of LEAD_DAYS) expect(ok({ leadDays, mutedKinds: [] })).toBe(true);
  expect(ok({ leadDays: 7, mutedKinds: Object.keys(REMINDER_KINDS) })).toBe(true);
  for (const leadDays of [-1, 4, 31, 1.5, "7", null]) expect(ok({ leadDays, mutedKinds: [] })).toBe(false);
  expect(ok({ leadDays: 7, mutedKinds: ["birthday"] })).toBe(false);
  expect(ok({ leadDays: 7 })).toBe(false);
});

test("one reminder is a notification about that event, opening its record", () => {
  const all = dueReminders(events(), TODAY, { leadDays: 7, mutedKinds: [] });
  const [visit, course, vaccine] = all.map((reminder) => digest([reminder], TODAY));
  expect(visit).toEqual({ title: "Miso: Thyroid recheck", body: "Today at 14:30", url: "/calendar?appointment=9" });
  expect(course).toEqual({ title: "Zeus: Amoxicillin: last day", body: "Tomorrow", url: "/pets/2/health" });
  expect(vaccine).toEqual({ title: "Miso: Rabies due", body: "In 7 days", url: "/pets/1/health" });
});

test("several reminders are one notification that opens the calendar", () => {
  const all = dueReminders(events(), TODAY, { leadDays: 7, mutedKinds: [] });
  expect(digest(all, TODAY)).toEqual({
    title: "3 reminders",
    body: "Miso: Thyroid recheck (today at 14:30)\nZeus: Amoxicillin: last day (tomorrow)\nMiso: Rabies due (in 7 days)",
    url: "/calendar",
  });
});

test("a long digest lists five reminders and counts the rest, with long lines cut", () => {
  const reason = "🐈".repeat(200);
  const data = {
    ...DATA,
    vaccinations: [],
    medications: [],
    appointments: Array.from({ length: 8 }, (_, i) => booked(i + 1, TODAY, null, reason)),
  };
  const all = dueReminders(events(data), TODAY, { leadDays: 0, mutedKinds: [] });
  const many = digest(all, TODAY);
  const lines = many.body.split("\n");
  expect(many.title).toBe("8 reminders");
  expect(lines).toHaveLength(6);
  expect(lines.at(-1)).toBe("and 3 more");
  // Cut by character, so an emoji is never split in two.
  expect(Array.from(lines[0]!)).toHaveLength(100);
  expect(lines[0]!.endsWith("🐈…")).toBe(true);
  expect(Array.from(digest(all.slice(0, 1), TODAY).title)).toHaveLength(100);
  // The whole message stays far below a push service's 4,096-byte limit.
  expect(new TextEncoder().encode(JSON.stringify(many)).length).toBeLessThan(3000);
});

test("a device is named after its browser and system", () => {
  const label = (userAgent: string) => deviceLabel(userAgent);
  expect(
    label(
      "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36",
    ),
  ).toBe("Chrome on Android");
  expect(
    label(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36 Edg/143.0",
    ),
  ).toBe("Edge on Windows");
  expect(label("Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0")).toBe("Firefox on Linux");
  expect(
    label(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15",
    ),
  ).toBe("Safari on Mac");
  // A web app opened from the iPhone's Home Screen names no browser.
  expect(
    label(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
    ),
  ).toBe("iPhone");
  expect(label("curl/8.5.0")).toBe("Browser");
  expect(label("")).toBe("Browser");
});
