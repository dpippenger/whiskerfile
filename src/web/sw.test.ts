import { afterEach, beforeAll, expect, test } from "bun:test";

// The service worker is plain JavaScript the browser runs on its own, so the
// test loads the same file against a stand-in for the worker's global scope.

type Shown = { title: string; options: { body: string; icon: string; data: { url: string } } };

const listeners: Record<string, (event: object) => void> = {};
const shown: Shown[] = [];
const opened: string[] = [];
const scope = {
  addEventListener: (type: string, listener: (event: object) => void) => {
    listeners[type] = listener;
  },
  registration: {
    showNotification: async (title: string, options: Shown["options"]) => {
      shown.push({ title, options });
    },
  },
  clients: {
    openWindow: async (url: string) => {
      opened.push(url);
    },
  },
};

/** Runs `work` with the stand-in as the worker's `self`, which the worker reads whenever it runs. */
async function asWorker(work: () => Promise<unknown>) {
  const globals = globalThis as unknown as { self: unknown };
  const real = globals.self;
  globals.self = scope;
  try {
    await work();
  } finally {
    globals.self = real;
  }
}

// The worker registers its listeners as it loads.
beforeAll(() => asWorker(() => import("./public/sw.js")));

afterEach(() => {
  shown.length = 0;
  opened.length = 0;
});

/** Fires an event and waits for what the worker asked the browser to wait for. */
async function fire(type: string, event: object) {
  const waited: Promise<unknown>[] = [];
  await asWorker(() => {
    listeners[type]!({ ...event, waitUntil: (promise: Promise<unknown>) => waited.push(promise) });
    return Promise.all(waited);
  });
  expect(waited).toHaveLength(1);
}

test("a push becomes a notification that carries the address to open", async () => {
  const message = { title: "Miso: Rabies due", body: "In 7 days", url: "/pets/1/health" };
  await fire("push", { data: { json: () => message } });
  expect(shown).toEqual([
    {
      title: "Miso: Rabies due",
      options: { body: "In 7 days", icon: "/icon-192.png", data: { url: "/pets/1/health" } },
    },
  ]);
});

test("a push that cannot be read still shows a notification", async () => {
  await fire("push", { data: null });
  await fire("push", {
    data: {
      json: () => {
        throw new SyntaxError("Unexpected end of JSON input");
      },
    },
  });
  expect(shown).toHaveLength(2);
  expect(shown[0]).toEqual({ title: "Whiskerfile", options: { body: "", icon: "/icon-192.png", data: { url: "/" } } });
});

test("tapping a notification closes it and opens its record", async () => {
  let closed = 0;
  const notification = { data: { url: "/calendar?appointment=9" }, close: () => closed++ };
  await fire("notificationclick", { notification });
  expect(closed).toBe(1);
  expect(opened).toEqual(["/calendar?appointment=9"]);
});
