import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { addDays } from "../shared/dates";
import { pushDevices, reminderLog } from "./db/schema";
import { sendReminders } from "./reminders";
import { startApi } from "./test-support";

const TODAY = "2026-12-08";
const pet = (name: string, deceasedOn: string | null = null) => ({
  name,
  species: "cat",
  breed: "",
  sex: "female",
  reproductive: "altered",
  dob: null,
  dobEstimated: false,
  coatColor: "",
  eyeColor: "",
  microchip: "",
  chipRegistryId: null,
  photoFileId: null,
  vetId: null,
  notes: "",
  deceasedOn,
});
const booked = (date: string, reason: string, time = "") => ({ date, time, vetId: null, reason, notes: "" });
const dose = (dueDate: string) => ({
  vaccine: "Rabies",
  dateGiven: "2025-12-15",
  dueDate,
  lot: "",
  vetId: null,
  notes: "",
});
const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
const subscription = (name: string) => ({
  endpoint: endpoint(name),
  keys: { p256dh: `B${"A".repeat(86)}`, auth: "A".repeat(22) },
});

// Failed pushes are logged; the tests that cause one read the lines here.
// Restored afterwards, since every test file shares one console.
const logged = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => logged.mockClear());
afterAll(() => logged.mockRestore());

/**
 * A household with Miso (a vaccine due Dec 15, a visit today at 14:30) and
 * Pepper, who has passed away but still has a vaccine due today. Riley
 * (a@example.com) has reminders on for a phone; Sam has signed in but has no
 * device yet. `status` is each push service's answer, by device name;
 * `sending` runs as each push leaves, before the push service answers, and
 * the answer waits for a promise it returns.
 */
async function household(status: Record<string, number> = {}, sending: (device: string) => unknown = () => {}) {
  const api = await startApi({
    pushStatus: async (device) => {
      const name = device.endpoint.split("/").at(-1)!;
      await sending(name);
      return status[name] ?? 201;
    },
  });
  const { call, token, db, ctx, pushed } = api;
  const sam = await token({ email: "sam@example.com" });
  const post = async (path: string, body: object, jwt?: string) => {
    const res = await call(path, { method: "POST", body, jwt });
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: number }).id;
  };
  const miso = await post("/api/pets", pet("Miso"));
  const pepper = await post("/api/pets", pet("Pepper", "2022-01-12"));
  await post(`/api/pets/${miso}/vaccinations`, dose("2026-12-15"));
  const visit = await post(`/api/pets/${miso}/appointments`, booked(TODAY, "Thyroid recheck", "14:30"));
  await post(`/api/pets/${pepper}/vaccinations`, dose(TODAY));
  await post("/api/reminders/devices", subscription("riley-phone"));
  await call("/api/me", { jwt: sam });

  const run = (today = TODAY) => sendReminders(ctx, today);
  /** What has been pushed since the last look, as "device: title | body". */
  const sent = () =>
    pushed
      .splice(0)
      .map(({ endpoint, message }) => `${endpoint.split("/").at(-1)}: ${message.title} | ${message.body}`);
  const log = () =>
    db
      .select()
      .from(reminderLog)
      .all()
      .map((row) => `${row.userId} ${row.eventKey} ${row.eventDate} ${row.stage} ${row.sentOn}`);
  const preferences = (leadDays: number, mutedKinds: string[] = [], jwt?: string) =>
    call("/api/reminders/preferences", { method: "PUT", body: { leadDays, mutedKinds }, jwt });
  return { ...api, sam, miso, visit, post, run, sent, log, preferences };
}

test("each person with a device gets one digest of what is due, and it is logged", async () => {
  const home = await household();
  await home.post("/api/reminders/devices", subscription("riley-laptop"));
  await home.post("/api/reminders/devices", subscription("sam-phone"), home.sam);
  await home.preferences(0, [], home.sam);

  await home.run();
  // Riley's lead time is the default week, so the vaccine is in; Sam asked for the day only.
  const both = "2 reminders | Miso: Thyroid recheck (today at 14:30)\nMiso: Rabies due (in 7 days)";
  expect(home.sent().sort()).toEqual([
    `riley-laptop: ${both}`,
    `riley-phone: ${both}`,
    "sam-phone: Miso: Thyroid recheck | Today at 14:30",
  ]);
  expect(home.log()).toEqual([
    `1 appointment-${home.visit} ${TODAY} day ${TODAY}`,
    `1 vaccine-1 2026-12-15 ahead ${TODAY}`,
    `2 appointment-${home.visit} ${TODAY} day ${TODAY}`,
  ]);
  // The contact given to the push service is the device owner's own address.
  await home.run("2026-12-15");
  expect(home.pushed.map((push) => push.ownerEmail).sort()).toEqual([
    "a@example.com",
    "a@example.com",
    "sam@example.com",
  ]);
});

test("a single reminder opens its record", async () => {
  const home = await household();
  await home.preferences(0);
  await home.run();
  expect(home.pushed.map((push) => push.message.url)).toEqual([`/calendar?appointment=${home.visit}`]);
  await home.run("2026-12-15");
  expect(home.pushed.at(-1)!.message).toEqual({
    title: "Miso: Rabies due",
    body: "Today",
    url: `/pets/${home.miso}/health`,
  });
});

test("running the job again the same day sends nothing, even for something new", async () => {
  const home = await household();
  await home.run();
  expect(home.sent()).toHaveLength(1);
  const before = home.log();

  // A restart keeps the database and nothing else: a second run finds the log.
  await home.run();
  await home.post(`/api/pets/${home.miso}/appointments`, booked(TODAY, "Walk-in"));
  await home.run();
  expect(home.sent()).toEqual([]);
  expect(home.log()).toEqual(before);

  // The walk-in was today only; tomorrow it is past, and nothing else is new.
  await home.run(addDays(TODAY, 1));
  expect(home.sent()).toEqual([]);
});

test("a reminder is in the log before its digest leaves", async () => {
  // What the log held at the moment each push went out.
  const seen: string[][] = [];
  const home = await household({}, () => seen.push(home.log()));
  await home.run();
  expect(seen).toEqual([
    [`1 appointment-${home.visit} ${TODAY} day ${TODAY}`, `1 vaccine-1 2026-12-15 ahead ${TODAY}`],
  ]);
});

test("two runs started together send one digest between them", async () => {
  const home = await household();
  await home.post("/api/reminders/devices", subscription("sam-phone"), home.sam);
  await Promise.all([home.run(), home.run(), home.run()]);
  const devices = home.sent().map((push) => push.slice(0, push.indexOf(":")));
  expect(devices.sort()).toEqual(["riley-phone", "sam-phone"]);
  expect(home.log()).toHaveLength(4);
});

test("a device removed while an earlier digest is being sent gets nothing", async () => {
  // Riley's push service does not answer until told to.
  const answer = Promise.withResolvers<void>();
  const home = await household({}, (device) => (device === "riley-phone" ? answer.promise : undefined));
  const samPhone = await home.post("/api/reminders/devices", subscription("sam-phone"), home.sam);

  const running = home.run();
  const removed = await home.call(`/api/reminders/devices/${samPhone}`, { method: "DELETE" });
  expect(removed.status).toBe(204);
  answer.resolve();
  await running;

  const both = "2 reminders | Miso: Thyroid recheck (today at 14:30)\nMiso: Rabies due (in 7 days)";
  expect(home.sent()).toEqual([`riley-phone: ${both}`]);
  const rileys = home.log();
  expect(rileys.map((row) => row[0])).toEqual(["1", "1"]);

  // Nothing was logged for Sam, so a device Sam turns on later today still gets today's digest.
  await home.post("/api/reminders/devices", subscription("sam-tablet"), home.sam);
  await home.run();
  expect(home.sent()).toEqual([`sam-tablet: ${both}`]);
  expect(home.log()).toHaveLength(4);
});

test("a preference changed while an earlier digest is being sent is followed", async () => {
  const answer = Promise.withResolvers<void>();
  const home = await household({}, (device) => (device === "riley-phone" ? answer.promise : undefined));
  await home.post("/api/reminders/devices", subscription("sam-phone"), home.sam);

  const running = home.run();
  expect((await home.preferences(7, ["appointment"], home.sam)).status).toBe(200);
  answer.resolve();
  await running;

  expect(home.sent().sort()).toEqual([
    "riley-phone: 2 reminders | Miso: Thyroid recheck (today at 14:30)\nMiso: Rabies due (in 7 days)",
    "sam-phone: Miso: Rabies due | In 7 days",
  ]);
});

test("across days and repeated runs each event is reminded once ahead and once on its day", async () => {
  const home = await household();
  const days: string[] = [];
  for (let offset = -3; offset <= 9; offset++) {
    const day = addDays(TODAY, offset);
    for (let run = 0; run < 3; run++) await home.run(day);
    for (const push of home.sent()) days.push(`${day} ${push}`);
  }
  expect(days).toEqual([
    // Dec 5 is three days before the visit, inside the week's lead time.
    "2026-12-05 riley-phone: Miso: Thyroid recheck | In 3 days at 14:30",
    "2026-12-08 riley-phone: 2 reminders | Miso: Thyroid recheck (today at 14:30)\nMiso: Rabies due (in 7 days)",
    "2026-12-15 riley-phone: Miso: Rabies due | Today",
  ]);
  const rows = home.log();
  expect(rows).toHaveLength(4);
  expect(new Set(rows.map((row) => row.split(" ").slice(0, 4).join(" "))).size).toBe(4);
});

test("a changed date is a new reminder; a longer lead time brings one forward", async () => {
  const home = await household();
  await home.preferences(0);
  await home.run();
  expect(home.sent()).toEqual(["riley-phone: Miso: Thyroid recheck | Today at 14:30"]);

  // The visit moves to Thursday, and Riley now wants two days' notice.
  await home.call(`/api/appointments/${home.visit}`, { method: "PUT", body: booked("2026-12-11", "Thyroid recheck") });
  await home.preferences(2);
  await home.run("2026-12-09");
  expect(home.sent()).toEqual(["riley-phone: Miso: Thyroid recheck | In 2 days"]);
  await home.run("2026-12-11");
  expect(home.sent()).toEqual(["riley-phone: Miso: Thyroid recheck | Today"]);
});

test("nothing is sent for a pet that has passed away, a muted kind, or a person with no device", async () => {
  const home = await household();
  // Pepper's vaccine is due today, and Miso's visit is today.
  await home.preferences(30, ["appointment", "vaccine"]);
  await home.run();
  expect(home.sent()).toEqual([]);
  expect(home.log()).toEqual([]);

  await home.preferences(30, ["appointment"]);
  await home.run();
  // Pepper's vaccine is due today too, and is not in it.
  expect(home.sent()).toEqual(["riley-phone: Miso: Rabies due | In 7 days"]);
  // Sam has no device: nothing sent, nothing logged for them.
  expect(home.log()).toEqual([`1 vaccine-1 2026-12-15 ahead ${TODAY}`]);
});

test("a device its push service no longer knows is removed", async () => {
  const status: Record<string, number> = { "riley-old": 410, "riley-lost": 404 };
  const home = await household(status);
  await home.post("/api/reminders/devices", subscription("riley-old"));
  await home.post("/api/reminders/devices", subscription("riley-lost"));

  await home.run();
  expect(home.sent()).toHaveLength(1);
  expect(
    home.db
      .select()
      .from(pushDevices)
      .all()
      .map((device) => device.endpoint),
  ).toEqual([endpoint("riley-phone")]);
  // The phone took the digest, so it counts as sent.
  expect(home.log()).toHaveLength(2);
});

test("a digest no device accepted is not logged, so a later run sends it", async () => {
  const status: Record<string, number> = { "riley-phone": 0, "riley-laptop": 503 };
  const home = await household(status);
  await home.post("/api/reminders/devices", subscription("riley-laptop"));

  await home.run();
  expect(home.sent()).toEqual([]);
  expect(home.log()).toEqual([]);
  expect(logged.mock.calls.map((call) => String(call[0]))).toEqual([
    "Push to device 1 failed: Unable to connect",
    "Reminders for user 1 were not delivered (status 0, 503)",
  ]);
  // A failing push service is not a reason to forget a device.
  expect(home.db.select().from(pushDevices).all()).toHaveLength(2);

  // The laptop's push service recovers: one device is enough.
  status["riley-laptop"] = 201;
  await home.run();
  expect(home.sent()).toEqual([
    "riley-laptop: 2 reminders | Miso: Thyroid recheck (today at 14:30)\nMiso: Rabies due (in 7 days)",
  ]);
  expect(home.log()).toHaveLength(2);
});

test("when every device is gone the reminders stay unsent", async () => {
  const home = await household({ "riley-phone": 410 });
  await home.run();
  expect(home.sent()).toEqual([]);
  expect(home.log()).toEqual([]);
  expect(home.db.select().from(pushDevices).all()).toEqual([]);
});
