import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import type { queries, within } from "@testing-library/react/pure";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { pushDevices, users } from "../../server/db/schema";
import { PUSH_PUBLIC_KEY, startApi } from "../../server/test-support";
import { settled, testQueryClient } from "../test-support";

// The Reminders card rendered in a DOM and wired to the real API in process,
// with a stand-in for the browser's own half: the notification permission,
// the service worker registration and its push subscription.

let rtl: typeof import("@testing-library/react/pure");
let RemindersSettings: typeof import("./reminders-settings").RemindersSettings;
let page: ReturnType<typeof within<typeof queries>>;

const globals = globalThis as unknown as Record<string, unknown>;
const realFetch = globalThis.fetch;
const ANDROID =
  "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36";

beforeAll(async () => {
  // Only the DOM comes from happy-dom; see lab-form.test.tsx.
  const native = {
    fetch,
    Request,
    Response,
    Headers,
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    setImmediate,
    clearImmediate,
    queueMicrotask,
    MessageChannel,
  };
  GlobalRegistrator.register({ url: "http://whiskerfile.test/settings" });
  Object.assign(globalThis, native);
  rtl = await import("@testing-library/react/pure");
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  ({ RemindersSettings } = await import("./reminders-settings"));
});

afterEach(async () => {
  // Before the stand-ins go, and before the DOM does after the last test.
  await settled(rtl.cleanup);
  globalThis.fetch = realFetch;
  uninstall();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await GlobalRegistrator.unregister();
});

type Subscribed = { endpoint: string; options: { userVisibleOnly: boolean; applicationServerKey: Uint8Array } };

function uninstall() {
  for (const name of ["PushManager", "Notification"]) {
    delete globals[name];
    delete (window as unknown as Record<string, unknown>)[name];
  }
  delete (navigator as unknown as Record<string, unknown>).serviceWorker;
}

/**
 * A browser that can be pushed to. `permission` is what the site has now and
 * `answer` what the person says when asked. The n-th subscription's endpoint
 * ends in `this-n`.
 */
function browser(permission: NotificationPermission = "default", answer: NotificationPermission = "granted") {
  const state = {
    /** The browser's one subscription. */
    subscription: null as Subscribed | null,
    made: 0,
    asked: 0,
    registered: [] as string[],
  };
  const registration = {
    pushManager: {
      getSubscription: async () => state.subscription,
      subscribe: async (options: Subscribed["options"]) => {
        if (state.subscription) throw new DOMException("Already subscribed", "InvalidStateError");
        const endpoint = `https://fcm.googleapis.com/fcm/send/this-${++state.made}`;
        const subscription = {
          endpoint,
          options,
          toJSON: () => ({ endpoint, keys: { p256dh: `B${"A".repeat(86)}`, auth: "A".repeat(22) } }),
          unsubscribe: async () => {
            state.subscription = null;
            return true;
          },
        };
        state.subscription = subscription;
        return subscription;
      },
    },
  };
  const notification = {
    permission,
    requestPermission: async () => {
      state.asked++;
      notification.permission = answer;
      return answer;
    },
  };
  const serviceWorker = {
    register: async (url: string) => {
      state.registered.push(url);
      return registration;
    },
    ready: Promise.resolve(registration),
    getRegistration: async () => (state.registered.length ? registration : undefined),
  };
  for (const scope of [globals, window as unknown as Record<string, unknown>]) {
    scope.PushManager = class {};
    scope.Notification = notification;
  }
  Object.defineProperty(navigator, "serviceWorker", { value: serviceWorker, configurable: true });
  return state;
}

/** The card for a@example.com, on an Android phone. `status` is the push service's answer for an endpoint. */
async function open(status: Record<string, number> = {}) {
  const api = await startApi({ pushStatus: (device) => status[device.endpoint] ?? 201 });
  globalThis.fetch = ((path: string, init?: RequestInit) =>
    api.call(path, {
      method: init?.method,
      headers: { "User-Agent": ANDROID },
      ...(typeof init?.body === "string" ? { raw: init.body } : {}),
    })) as unknown as typeof fetch;
  page = rtl.within(document.body);
  const render = () =>
    rtl.render(
      <QueryClientProvider client={testQueryClient()}>
        <RemindersSettings />
      </QueryClientProvider>,
    );
  render();
  await page.findByRole("heading", { name: "Reminders" });
  const devices = () => api.db.select().from(pushDevices).all();
  /** Presses a button once it can be pressed: the buttons are disabled while the last action settles. */
  const press = async (name: string) => {
    const button = () => page.getByRole("button", { name }) as HTMLButtonElement;
    await rtl.waitFor(() => expect(button().disabled).toBe(false));
    rtl.fireEvent.click(button());
  };
  /** Another browser of the same person, or of `jwt`'s. */
  const elsewhere = (name: string, jwt?: string) =>
    api.call("/api/reminders/devices", {
      method: "POST",
      jwt,
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0" },
      body: {
        endpoint: `https://updates.push.services.mozilla.com/wpush/v2/${name}`,
        keys: { p256dh: `B${"A".repeat(86)}`, auth: "A".repeat(22) },
      },
    });
  /** Leaves Settings and comes back: everything is read again. */
  const reopen = async () => {
    rtl.cleanup();
    render();
    await page.findByRole("heading", { name: "Reminders" });
  };
  return { ...api, devices, press, elsewhere, reopen };
}

test("a browser that cannot be pushed to says what an iPhone needs and offers no switch", async () => {
  await open();
  expect(page.getByText(/This browser can't show notifications\. On an iPhone or iPad, add Whiskerfile/)).toBeTruthy();
  expect(page.queryByRole("button", { name: "Turn on" })).toBeNull();
  // What to be reminded of is the person's, so it is still offered.
  expect(page.getByLabelText("First reminder")).toBeTruthy();
});

test("reminders are turned on for this device, tested, and turned off", async () => {
  const state = browser();
  const screen = await open();
  expect(page.getByText("Reminders are off for this device.")).toBeTruthy();
  expect(page.queryByRole("button", { name: "Send a test" })).toBeNull();
  expect(page.queryByRole("list", { name: "Your devices" })).toBeNull();

  await screen.press("Turn on");
  await page.findByText("Reminders are on for this device.");
  // Asked in the press, then the service worker and a subscription for the server's key.
  expect(state.asked).toBe(1);
  expect(state.registered).toEqual(["/sw.js"]);
  expect(state.subscription!.options.userVisibleOnly).toBe(true);
  expect(Buffer.from(state.subscription!.options.applicationServerKey).toString("base64url")).toBe(PUSH_PUBLIC_KEY);
  expect(screen.devices()).toMatchObject([{ userId: 1, endpoint: state.subscription!.endpoint }]);
  const listed = rtl.within(page.getByRole("list", { name: "Your devices" })).getAllByRole("listitem");
  expect(listed.map((item) => item.textContent)).toEqual([
    expect.stringMatching(/^Chrome on AndroidAdded .*This device$/),
  ]);

  await screen.press("Send a test");
  await page.findByText("Sent. It should arrive in a moment.");
  expect(screen.pushed).toEqual([
    {
      endpoint: state.subscription!.endpoint,
      message: { title: "Whiskerfile", body: "Reminders are on for this device.", url: "/settings" },
      ownerEmail: "a@example.com",
    },
  ]);

  await screen.press("Turn off");
  await page.findByText("Reminders are off for this device.");
  expect(state.subscription).toBeNull();
  expect(screen.devices()).toEqual([]);
  expect(page.queryByText("Sent. It should arrive in a moment.")).toBeNull();
});

test("a refused permission is explained and nothing is stored", async () => {
  const state = browser("default", "denied");
  const screen = await open();
  await screen.press("Turn on");
  await page.findByText("Notifications are blocked for Whiskerfile in this browser's settings.");
  expect(state.registered).toEqual([]);
  expect(state.subscription).toBeNull();
  expect(screen.devices()).toEqual([]);
  expect(page.getByText("Reminders are off for this device.")).toBeTruthy();
  // Blocked now, so the switch is no use until the browser's setting changes.
  expect((page.getByRole("button", { name: "Turn on" }) as HTMLButtonElement).disabled).toBe(true);
});

test("a permission prompt closed without an answer leaves reminders off", async () => {
  const state = browser("default", "default");
  const screen = await open();
  await screen.press("Turn on");
  await page.findByText("Notifications were not allowed, so reminders are still off.");
  expect(screen.devices()).toEqual([]);
  // Asking again is possible.
  await rtl.waitFor(() =>
    expect((page.getByRole("button", { name: "Turn on" }) as HTMLButtonElement).disabled).toBe(false),
  );
  expect(state.asked).toBe(1);
});

test("notifications already blocked for the site are said to be, with the switch disabled", async () => {
  browser("denied");
  await open();
  await rtl.waitFor(() =>
    expect(page.getByText("Notifications are blocked for Whiskerfile in this browser's settings.")).toBeTruthy(),
  );
  expect((page.getByRole("button", { name: "Turn on" }) as HTMLButtonElement).disabled).toBe(true);
});

test("a device removed elsewhere reads as off, and turning on again makes a fresh subscription", async () => {
  const state = browser();
  const screen = await open();
  await screen.press("Turn on");
  await page.findByText("Reminders are on for this device.");
  const first = state.subscription!.endpoint;

  // Removed from another device: the browser still holds its subscription.
  screen.db.delete(pushDevices).run();
  await screen.reopen();
  await page.findByText("Reminders are off for this device.");
  expect(state.subscription!.endpoint).toBe(first);

  await screen.press("Turn on");
  await page.findByText("Reminders are on for this device.");
  expect(state.subscription!.endpoint).not.toBe(first);
  expect(screen.devices().map((device) => device.endpoint)).toEqual([state.subscription!.endpoint]);
});

test("a test to a subscription the push service has dropped says so and reads as off", async () => {
  browser();
  const screen = await open({ "https://fcm.googleapis.com/fcm/send/this-1": 410 });
  await screen.press("Turn on");
  await page.findByText("Reminders are on for this device.");
  await screen.press("Send a test");
  await page.findByText("This device is no longer subscribed. Turn reminders on again.");
  await page.findByText("Reminders are off for this device.");
  expect(screen.devices()).toEqual([]);
});

test("what to be reminded of is saved as it is changed", async () => {
  const screen = await open();
  const me = () => screen.db.select().from(users).get()!;
  const kinds = [
    "Vaccines due",
    "Medication courses ending",
    "Medication doses due",
    "Medication supplies running out",
    "Appointments",
  ];
  const checked = () => kinds.map((kind) => (page.getByLabelText(kind) as HTMLInputElement).checked);
  expect(checked()).toEqual([true, true, true, true, true]);
  expect((page.getByLabelText("First reminder") as HTMLSelectElement).value).toBe("7");
  expect(rtl.within(page.getByLabelText("First reminder")).getAllByRole("option")).toHaveLength(7);

  rtl.fireEvent.click(page.getByLabelText("Appointments"));
  await rtl.waitFor(() => expect(checked()).toEqual([true, true, true, true, false]));
  expect(me()).toMatchObject({ reminderLeadDays: 7, reminderMutedKinds: ["appointment"] });

  rtl.fireEvent.change(page.getByLabelText("First reminder"), { target: { value: "0" } });
  await rtl.waitFor(() => expect(me().reminderLeadDays).toBe(0));
  await rtl.waitFor(() => expect((page.getByLabelText("First reminder") as HTMLSelectElement).value).toBe("0"));
  expect(page.getByRole("option", { name: "On the day only" })).toBeTruthy();

  rtl.fireEvent.click(page.getByLabelText("Appointments"));
  await rtl.waitFor(() => expect(checked()).toEqual([true, true, true, true, true]));
  expect(me()).toMatchObject({ reminderLeadDays: 0, reminderMutedKinds: [] });
});

test("a person's other devices and the household's are listed, and any can be removed", async () => {
  const state = browser();
  const screen = await open();
  await screen.elsewhere("laptop");
  await screen.elsewhere("sam", await screen.token({ email: "sam@example.com" }));
  await screen.press("Turn on");
  await page.findByText("Reminders are on for this device.");

  const listed = (name: string) =>
    rtl
      .within(page.getByRole("list", { name }))
      .getAllByRole("listitem")
      .map((item) => item.textContent!.replace(/Added.*?(This device|Remove)$/, "($1)"));
  expect(listed("Your devices")).toEqual(["Firefox on Linux(Remove)", "Chrome on Android(This device)"]);
  expect(listed("Other people's devices")).toEqual(["Firefox on Linuxsam@example.com · (Remove)"]);

  await screen.press("Remove Firefox on Linux");
  await rtl.waitFor(() => expect(listed("Your devices")).toEqual(["Chrome on Android(This device)"]));
  expect(screen.devices().map((device) => device.endpoint)).toEqual([
    "https://updates.push.services.mozilla.com/wpush/v2/sam",
    state.subscription!.endpoint,
  ]);

  // Sam has left the household; their phone would go on getting reminders.
  await screen.press("Remove sam@example.com's Firefox on Linux");
  // (Compared as a boolean: printing a DOM node for each failed try outlasts the wait.)
  await rtl.waitFor(() => expect(page.queryByRole("list", { name: "Other people's devices" }) === null).toBe(true));
  expect(screen.devices().map((device) => device.endpoint)).toEqual([state.subscription!.endpoint]);
  expect(page.getByText("Reminders are on for this device.")).toBeTruthy();
});
