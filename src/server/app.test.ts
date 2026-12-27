import { expect, test } from "bun:test";
import { createAuthenticator } from "./auth";
import { openDb } from "./db";
import { backupRuns, users } from "./db/schema";
import { startApi } from "./test-support";

async function setup() {
  const api = await startApi();
  const get = (path: string, jwt?: string) => api.call(path, { jwt: jwt ?? null });
  return { ...api, get };
}

test("requests without a valid Access token are rejected", async () => {
  const { token, get, call, otherKey, db } = await setup();
  const rejected = [
    undefined,
    "not-a-jwt",
    await token({ email: "a@example.com" }, { aud: "another-app" }),
    await token({ email: "a@example.com" }, { iss: "https://other.cloudflareaccess.com" }),
    await token({ email: "a@example.com" }, { exp: "-1m" }),
    await token({ email: "a@example.com" }, { key: otherKey }),
    await token({ sub: "service-token" }),
    // What Cloudflare signs for an Access service token; it opens /mcp only.
    await token({ common_name: "abc123.access", sub: "" }),
  ];
  for (const jwt of rejected) {
    for (const path of [
      "/api/me",
      "/api/chats",
      "/api/chats/1",
      "/api/backups",
      "/api/backups/1/download",
      "/api/pets",
      "/api/pets/1",
      "/api/files/1",
      "/api/chip-registries",
      "/api/vets",
      "/api/vets/1",
      "/api/pets/1/records",
      "/api/pets/1/measurements?kind=weight",
      "/api/analytes",
      "/api/pets/1/labs",
      "/api/series/metrics",
      "/api/series?metric=weight",
      "/api/pets/1/health",
      "/api/pets/1/report.pdf",
      "/api/calendar",
      "/api/calendar/doses?month=2026-11",
      "/api/reminders",
      "/api/ai/settings",
      "/api/ai/models/openai",
      "/api/mcp-tokens",
      "/api/unknown",
    ]) {
      expect((await get(path, jwt)).status).toBe(401);
    }
  }
  expect((await call("/api/backups", { method: "POST", jwt: null })).status).toBe(401);
  expect(db.select().from(users).all()).toEqual([]);
});

test("a valid token signs in and creates the user once", async () => {
  const { token, get, db } = await setup();
  const jwt = await token({ email: "Riley@Example.com" });
  const first = await get("/api/me", jwt);
  expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({ email: "riley@example.com", name: "riley" });
  await get("/api/me", jwt);
  expect(db.select().from(users).all()).toHaveLength(1);
});

test("a write sent by another site's page is refused, and the app's own or a script's is not", async () => {
  const { call } = await setup();
  // A form on another site can post text that reads as JSON, with the visitor's Access cookie.
  const add = (site?: string, jwt?: null) =>
    call("/api/vets", {
      method: "POST",
      body: { name: "Dr. Okafor", clinic: "", phone: "", email: "", address: "", website: "", notes: "" },
      headers: site ? { "Sec-Fetch-Site": site } : {},
      jwt,
    });
  expect((await add("cross-site")).status).toBe(403);
  expect((await add("same-site")).status).toBe(403);
  expect((await add("cross-site", null)).status).toBe(401);
  expect(await (await call("/api/vets")).json()).toEqual([]);
  expect((await add("same-origin")).status).toBe(201);
  expect((await add()).status).toBe(201);
  // Following a link to the app from elsewhere still reads.
  expect((await call("/api/vets", { headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(200);
});

test("dev mode signs in a fixed local user without a token", async () => {
  const { db } = openDb(":memory:");
  const user = await createAuthenticator(db, { mode: "dev" })(new Request("http://localhost/api/me"));
  expect(user?.email).toBe("dev@localhost");
});

test("the backup list keeps every downloadable snapshot beyond recent history", async () => {
  const { call, db } = await setup();
  db.insert(backupRuns).values({ startedAt: 1, status: "ok", file: "old-kept.sqlite" }).run();
  db.insert(backupRuns).values({ startedAt: 2, status: "ok" }).run();
  for (let i = 0; i < 25; i++)
    db.insert(backupRuns)
      .values({ startedAt: 10 + i, status: "failed" })
      .run();

  const res = await call("/api/backups");
  const runs = (await res.json()) as { file: string | null }[];
  expect(runs).toHaveLength(21);
  expect(runs.at(-1)?.file).toBe("old-kept.sqlite");
});

test("a backup can be run, listed and downloaded", async () => {
  const { call } = await setup();

  const run = (await (await call("/api/backups", { method: "POST" })).json()) as {
    id: number;
    status: string;
    file: string;
  };
  expect(run.status).toBe("ok");
  expect(await (await call("/api/backups")).json()).toMatchObject([{ id: run.id, status: "ok" }]);

  const download = await call(`/api/backups/${run.id}/download`);
  expect(download.headers.get("content-disposition")).toContain(run.file);
  expect(new TextDecoder().decode((await download.arrayBuffer()).slice(0, 15))).toBe("SQLite format 3");
  expect((await call("/api/backups/999/download")).status).toBe(404);
});

test("writes are rejected without a valid Access token", async () => {
  const { call } = await setup();
  const writes: [string, string][] = [
    ["POST", "/api/pets"],
    ["PUT", "/api/pets/1"],
    ["DELETE", "/api/pets/1"],
    ["POST", "/api/files"],
    ["POST", "/api/chip-registries"],
    ["PUT", "/api/chip-registries/1"],
    ["DELETE", "/api/chip-registries/1"],
    ["POST", "/api/vets"],
    ["PUT", "/api/vets/1"],
    ["DELETE", "/api/vets/1"],
    ["PATCH", "/api/me"],
    ["POST", "/api/pets/1/entries"],
    ["PUT", "/api/entries/1"],
    ["DELETE", "/api/entries/1"],
    ["POST", "/api/pets/1/measurements"],
    ["PUT", "/api/measurements/1"],
    ["DELETE", "/api/measurements/1"],
    ["POST", "/api/pets/1/attachments"],
    ["PUT", "/api/attachments/1"],
    ["DELETE", "/api/attachments/1"],
    ["PUT", "/api/files/1/preview"],
    ["POST", "/api/pets/1/labs"],
    ["PUT", "/api/labs/1"],
    ["DELETE", "/api/labs/1"],
    ["POST", "/api/labs/import"],
    ["POST", "/api/pets/1/chat"],
    ["POST", "/api/chats"],
    ["PUT", "/api/chats/1"],
    ["DELETE", "/api/chats/1"],
    ["POST", "/api/analytes"],
    ["PUT", "/api/analytes/1"],
    ["DELETE", "/api/analytes/1"],
    ["POST", "/api/pets/1/vaccinations"],
    ["PUT", "/api/vaccinations/1"],
    ["DELETE", "/api/vaccinations/1"],
    ["POST", "/api/pets/1/medications"],
    ["PUT", "/api/medications/1"],
    ["DELETE", "/api/medications/1"],
    ["POST", "/api/medications/1/doses"],
    ["PUT", "/api/medication-doses/1"],
    ["DELETE", "/api/medication-doses/1"],
    ["POST", "/api/medications/1/supplies"],
    ["PUT", "/api/medication-supplies/1"],
    ["DELETE", "/api/medication-supplies/1"],
    ["POST", "/api/pets/1/conditions"],
    ["PUT", "/api/conditions/1"],
    ["DELETE", "/api/conditions/1"],
    ["POST", "/api/pets/1/appointments"],
    ["PUT", "/api/appointments/1"],
    ["DELETE", "/api/appointments/1"],
    ["PUT", "/api/reminders/preferences"],
    ["POST", "/api/reminders/devices"],
    ["DELETE", "/api/reminders/devices/1"],
    ["POST", "/api/reminders/devices/1/test"],
    ["PUT", "/api/ai/settings"],
    ["PUT", "/api/ai/keys/openai"],
    ["DELETE", "/api/ai/keys/openai"],
    ["POST", "/api/mcp-tokens"],
    ["DELETE", "/api/mcp-tokens/1"],
  ];
  for (const [method, path] of writes) {
    expect((await call(path, { method, body: {}, jwt: null })).status).toBe(401);
  }
});
