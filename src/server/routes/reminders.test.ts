import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { pushDevices, reminderLog, users } from "../db/schema";
import type { ReminderDevice, ReminderSettings } from "./reminders";
import { PUSH_PUBLIC_KEY, startApi } from "../test-support";

const ANDROID =
  "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0";
const KEYS = { p256dh: `B${"A".repeat(86)}`, auth: "A".repeat(22) };
const subscription = (endpoint = "https://fcm.googleapis.com/fcm/send/phone", keys: object = KEYS) => ({
  endpoint,
  keys,
});

// Failed pushes are logged; the tests that cause one read the lines here.
// Restored afterwards, since every test file shares one console.
const logged = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => logged.mockClear());
afterAll(() => logged.mockRestore());

async function setup(status: Record<string, number> = {}) {
  const api = await startApi({ pushStatus: (device) => status[device.endpoint] ?? 201 });
  const sam = await api.token({ email: "sam@example.com" });
  const settings = async (jwt?: string) =>
    (await (await api.call("/api/reminders", { jwt })).json()) as ReminderSettings;
  const subscribe = (body: object, userAgent = ANDROID, jwt?: string) =>
    api.call("/api/reminders/devices", { method: "POST", body, jwt, headers: { "User-Agent": userAgent } });
  const device = async (body: object, userAgent = ANDROID, jwt?: string) =>
    (await (await subscribe(body, userAgent, jwt)).json()) as ReminderDevice;
  const fields = async (res: Response) => ((await res.json()) as { fields?: Record<string, string> }).fields;
  const message = async (res: Response) => ((await res.json()) as { error: string }).error;
  return { ...api, sam, settings, subscribe, device, fields, message };
}

test("a person starts with a week's notice of every kind and no devices", async () => {
  const { settings } = await setup();
  expect(await settings()).toEqual({
    publicKey: PUSH_PUBLIC_KEY,
    leadDays: 7,
    mutedKinds: [],
    devices: [],
    others: [],
  });
});

test("preferences are saved for the signed-in person only", async () => {
  const { call, settings, fields, sam } = await setup();
  const put = (body: object) => call("/api/reminders/preferences", { method: "PUT", body });

  const saved = await put({ leadDays: 2, mutedKinds: ["medication"] });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ leadDays: 2, mutedKinds: ["medication"] });
  expect(await settings()).toMatchObject({ leadDays: 2, mutedKinds: ["medication"] });
  expect(await settings(sam)).toMatchObject({ leadDays: 7, mutedKinds: [] });

  const refused = await put({ leadDays: 5, mutedKinds: ["birthday"] });
  expect(refused.status).toBe(400);
  expect(await fields(refused)).toEqual({
    leadDays: "Choose one of the listed options",
    "mutedKinds.0": expect.any(String),
  });
  expect((await call("/api/reminders/preferences", { method: "PUT", raw: "{" })).status).toBe(400);
  expect(await settings()).toMatchObject({ leadDays: 2, mutedKinds: ["medication"] });
});

test("subscribing stores the device under a name from its browser", async () => {
  const { subscribe, settings, db } = await setup();
  const res = await subscribe(subscription());
  expect(res.status).toBe(201);
  const created = (await res.json()) as ReminderDevice;
  expect(created).toEqual({
    id: 1,
    label: "Chrome on Android",
    endpoint: "https://fcm.googleapis.com/fcm/send/phone",
    createdAt: expect.any(Number),
  });
  expect((await settings()).devices).toEqual([created]);
  // The keys stay on the server.
  expect(db.select().from(pushDevices).get()).toMatchObject({ userId: 1, ...KEYS });
});

test("the same browser subscribing again replaces its device, whoever is signed in", async () => {
  const { device, settings, sam, db } = await setup();
  const first = await device(subscription());
  const other = await device(subscription("https://updates.push.services.mozilla.com/wpush/v2/laptop"), FIREFOX);
  expect((await settings()).devices.map((d) => d.label)).toEqual(["Chrome on Android", "Firefox on Linux"]);

  // Sam signs in on the phone Riley used and turns reminders on: it is Sam's now.
  const fresh = { p256dh: `B${"C".repeat(86)}`, auth: "C".repeat(22) };
  const again = await device(subscription(first.endpoint, fresh), FIREFOX, sam);
  expect(again).toMatchObject({ id: first.id, label: "Firefox on Linux", createdAt: first.createdAt });
  expect((await settings()).devices).toEqual([other]);
  expect((await settings(sam)).devices).toEqual([again]);
  expect(db.select().from(pushDevices).all()).toHaveLength(2);
  expect(db.select().from(pushDevices).all()[0]).toMatchObject({ userId: 2, ...fresh });
});

test("only a push service's own address is accepted", async () => {
  const { subscribe, fields, db } = await setup();
  for (const endpoint of [
    "https://fcm.googleapis.com/fcm/send/a",
    "https://updates.push.services.mozilla.com/wpush/v2/a",
    "https://web.push.apple.com/QGk",
    "https://wns2-par02p.notify.windows.com/w/?token=a",
  ]) {
    expect((await subscribe(subscription(endpoint))).status).toBe(201);
  }
  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/a",
    "https://localhost:3000/api/backups",
    "https://169.254.169.254/latest/meta-data",
    "https://fcm.googleapis.com.example.net/send",
    "https://notfcm.googleapis.com/send",
    "https://example.net/?fcm.googleapis.com",
    "https://fcm.googleapis.com@example.net/send",
    `https://fcm.googleapis.com/${"a".repeat(2048)}`,
    "fcm.googleapis.com",
    "",
  ]) {
    const res = await subscribe(subscription(endpoint));
    expect(res.status).toBe(400);
    expect(Object.keys((await fields(res))!)).toEqual(["endpoint"]);
  }
  expect(db.select().from(pushDevices).all()).toHaveLength(4);
});

test("a subscription needs both of its keys, well formed", async () => {
  const { subscribe, fields, db } = await setup();
  // Padded base64url is the same key.
  const padded = await subscribe(subscription(undefined, { p256dh: `${KEYS.p256dh}=`, auth: `${KEYS.auth}==` }));
  expect(padded.status).toBe(201);
  for (const [keys, field] of [
    [{ ...KEYS, p256dh: "short" }, "keys.p256dh"],
    [{ ...KEYS, p256dh: `${KEYS.p256dh}A` }, "keys.p256dh"],
    [{ ...KEYS, p256dh: `B${"+".repeat(86)}` }, "keys.p256dh"],
    [{ ...KEYS, auth: "" }, "keys.auth"],
    [{ p256dh: KEYS.p256dh }, "keys.auth"],
  ] as const) {
    const res = await subscribe(subscription("https://fcm.googleapis.com/fcm/send/other", keys));
    expect(res.status).toBe(400);
    expect(Object.keys((await fields(res))!)).toEqual([field]);
  }
  expect((await subscribe({ endpoint: "https://fcm.googleapis.com/fcm/send/other" })).status).toBe(400);
  expect(db.select().from(pushDevices).all()).toHaveLength(1);
});

test("a person sees their own devices, and the rest of the household's by owner only", async () => {
  const { device, settings, sam } = await setup();
  const mine = await device(subscription());
  const theirs = await device(subscription("https://fcm.googleapis.com/fcm/send/sam"), FIREFOX, sam);

  const riley = await settings();
  expect(riley.devices).toEqual([mine]);
  // No endpoint: nothing here would let one person push to another's device.
  expect(riley.others).toEqual([
    { id: theirs.id, label: "Firefox on Linux", createdAt: theirs.createdAt, owner: "sam@example.com" },
  ]);
  expect(await settings(sam)).toMatchObject({
    devices: [theirs],
    others: [{ id: mine.id, label: "Chrome on Android", createdAt: mine.createdAt, owner: "a@example.com" }],
  });
});

test("anyone in the household can remove a device, their own or someone else's", async () => {
  const { call, device, settings, sam, message } = await setup();
  const mine = await device(subscription());
  const theirs = await device(subscription("https://fcm.googleapis.com/fcm/send/sam"), ANDROID, sam);
  const remove = (id: number | string, jwt?: string) => call(`/api/reminders/devices/${id}`, { method: "DELETE", jwt });

  for (const id of [999, "abc", "1.5", 0]) {
    const res = await remove(id);
    expect(res.status).toBe(404);
    expect(await message(res)).toBe("Device not found");
  }
  expect((await settings(sam)).devices).toEqual([theirs]);

  expect((await remove(mine.id)).status).toBe(204);
  expect((await settings()).devices).toEqual([]);
  expect((await remove(mine.id)).status).toBe(404);

  // Sam has left the household: Riley stops the reminders to Sam's phone.
  expect((await remove(theirs.id)).status).toBe(204);
  expect(await settings()).toMatchObject({ devices: [], others: [] });
});

test("a test notification goes to the chosen device, the person's own, and opens Settings", async () => {
  const { call, device, pushed, sam, message, timeouts } = await setup();
  const phone = await device(subscription());
  await device(subscription("https://fcm.googleapis.com/fcm/send/laptop"));
  const theirs = await device(subscription("https://fcm.googleapis.com/fcm/send/sam"), ANDROID, sam);
  const send = (id: number | string) => call(`/api/reminders/devices/${id}/test`, { method: "POST" });

  expect((await send(phone.id)).status).toBe(204);
  // The request may wait as long as the push service is given to answer, and a little more.
  expect(timeouts).toEqual([15]);
  expect(pushed).toEqual([
    {
      endpoint: phone.endpoint,
      message: { title: "Whiskerfile", body: "Reminders are on for this device.", url: "/settings" },
      ownerEmail: "a@example.com",
    },
  ]);
  for (const id of [theirs.id, 999, "abc"]) {
    const res = await send(id);
    expect(res.status).toBe(404);
    expect(await message(res)).toBe("Device not found");
  }
  expect(pushed).toHaveLength(1);
});

test("a test to a device its push service no longer knows removes the device", async () => {
  const gone = "https://fcm.googleapis.com/fcm/send/gone";
  const lost = "https://fcm.googleapis.com/fcm/send/lost";
  const { call, device, settings, message } = await setup({ [gone]: 410, [lost]: 404 });
  for (const endpoint of [gone, lost]) {
    const { id } = await device(subscription(endpoint));
    const res = await call(`/api/reminders/devices/${id}/test`, { method: "POST" });
    expect(res.status).toBe(410);
    expect(await message(res)).toBe("This device is no longer subscribed. Turn reminders on again.");
  }
  expect((await settings()).devices).toEqual([]);
});

test("a test the push service refuses or never gets says so and keeps the device", async () => {
  const refused = "https://fcm.googleapis.com/fcm/send/refused";
  const down = "https://fcm.googleapis.com/fcm/send/down";
  const { call, device, settings, message, pushed } = await setup({ [refused]: 403, [down]: 0 });
  const test = async (endpoint: string) => {
    const { id } = await device(subscription(endpoint));
    return call(`/api/reminders/devices/${id}/test`, { method: "POST" });
  };

  const forbidden = await test(refused);
  expect(forbidden.status).toBe(502);
  expect(await message(forbidden)).toBe("The push service refused the notification (403).");
  const unreachable = await test(down);
  expect(unreachable.status).toBe(502);
  expect(await message(unreachable)).toBe("The push service could not be reached.");
  expect(logged.mock.calls.map((call) => String(call[0]))).toEqual(["Push to device 2 failed: Unable to connect"]);
  expect((await settings()).devices).toHaveLength(2);
  expect(pushed).toEqual([]);
});

test("removing a person removes their devices and their log", async () => {
  const { device, db } = await setup();
  await device(subscription());
  db.insert(reminderLog)
    .values({ userId: 1, eventKey: "vaccine-1", eventDate: "2026-12-15", stage: "ahead", sentOn: "2026-12-08" })
    .run();
  db.delete(users).run();
  expect(db.select().from(pushDevices).all()).toEqual([]);
  expect(db.select().from(reminderLog).all()).toEqual([]);
});
