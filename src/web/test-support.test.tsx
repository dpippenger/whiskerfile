import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { notifyManager, QueryObserver } from "@tanstack/react-query";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { useEffect } from "react";
import { settled, testQueryClient } from "./test-support";

let createRoot: typeof import("react-dom/client").createRoot;

beforeAll(async () => {
  // Only the DOM comes from happy-dom; timers stay Bun's (see routes/lab-form.test.tsx).
  const native = { setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, queueMicrotask, MessageChannel };
  GlobalRegistrator.register({ url: "http://whiskerfile.test/" });
  Object.assign(globalThis, native);
  ({ createRoot } = await import("react-dom/client"));
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

test("settled unmounts, then waits for requests in flight and for their notifications", async () => {
  const client = testQueryClient();
  let respond!: (data: string) => void;
  const observer = new QueryObserver(client, {
    queryKey: ["pets"],
    queryFn: () => new Promise<string>((resolve) => (respond = resolve)),
  });
  // Subscribed the way a component is: told of each change in a later task.
  const told: string[] = [];
  observer.subscribe(notifyManager.batchCalls((result) => void told.push(result.status)));

  const order: string[] = [];
  const waiting = settled(() => void order.push("unmounted")).then(() => order.push("settled"));
  expect(order).toEqual(["unmounted"]);
  respond("Miso");
  await waiting;
  expect(order).toEqual(["unmounted", "settled"]);
  expect(told.at(-1)).toBe("success");
  expect(client.isFetching()).toBe(0);
});

test("settled waits for a request started by the one before it", async () => {
  const client = testQueryClient();
  let respond!: (data: string) => void;
  const refetched = new Promise<string>((resolve) => (respond = resolve));
  let saved = false;
  // As a form does on saving: the list is fetched again once the save has answered.
  const save = client
    .getMutationCache()
    .build(client, {
      mutationFn: async () => {},
      onSuccess: () => {
        saved = true;
        void client.fetchQuery({ queryKey: ["pets"], queryFn: () => refetched });
      },
    })
    .execute(undefined);

  let done = false;
  const waiting = settled(() => {}).then(() => (done = true));
  await save;
  expect(saved).toBe(true);
  expect(done).toBe(false);
  respond("Miso");
  await waiting;
  expect(client.isFetching() + client.isMutating()).toBe(0);
});

test("settled waits for the work React queued outside act", async () => {
  // Proves the queue waited on is the one react-dom schedules on, not a second copy of it.
  const ran: string[] = [];
  function Screen() {
    useEffect(() => void ran.push("effect"), []);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  root.render(<Screen />);
  expect(ran).toEqual([]);
  await settled(() => {});
  expect(ran).toEqual(["effect"]);
  // Unmounting outside act queues work of its own, which must not outlive the file's DOM.
  await settled(() => root.unmount());
});
