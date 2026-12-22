import { notifyManager, QueryClient } from "@tanstack/react-query";
import { unstable_IdlePriority, unstable_scheduleCallback } from "scheduler";

// Support for tests that render a screen in a DOM (happy-dom) registered for
// one test file. Work a test leaves running must finish while that DOM is
// still there: React and TanStack Query both read `window` when a late
// callback reaches them, and bun reports the ReferenceError as an unhandled
// error after tests that all passed.

const clients: QueryClient[] = [];

/** The QueryClient for a rendered screen; `settled` waits for what it starts. */
export function testQueryClient(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return client;
}

const busy = () => clients.some((c) => c.isFetching() + c.isMutating() > 0);

/** Resolves once no query or mutation is running, as the caches report it. */
function idle(): Promise<void> {
  return new Promise((resolve) => {
    if (!busy()) return resolve();
    const check = () => {
      if (busy()) return;
      for (const stop of stops) stop();
      resolve();
    };
    const stops = clients.flatMap((c) => [c.getQueryCache().subscribe(check), c.getMutationCache().subscribe(check)]);
  });
}

/**
 * Unmounts the test's screens with `unmount` (testing-library's `cleanup`),
 * then waits for everything they left behind: requests still in flight, the
 * notifications TanStack Query has queued for them, and the tasks React has
 * scheduled. Each is waited for on its own queue, never by the clock. Call it
 * from `afterEach`, before the file's DOM is unregistered.
 */
export async function settled(unmount: () => void): Promise<void> {
  unmount();
  do {
    await idle();
    // Notifications run in the order they were queued, so this one follows
    // every one already waiting. A callback may start another request.
  } while (await new Promise<boolean>((resolve) => notifyManager.schedule(() => resolve(busy()))));
  // React runs its tasks by priority: the lowest comes after all of the others.
  await new Promise<void>((resolve) => void unstable_scheduleCallback(unstable_IdlePriority, () => resolve()));
  for (const client of clients.splice(0)) client.clear();
}

/**
 * Leaves a date, time or number input half typed, or with a date that doesn't
 * exist, by standing in for what a browser then reports: an empty value and
 * `badInput`, which happy-dom doesn't model. `badInput: false` is the input
 * once finished or cleared.
 */
export function setBadInput(input: HTMLElement, badInput: boolean) {
  Object.defineProperty(input, "validity", { value: { badInput }, configurable: true });
}
