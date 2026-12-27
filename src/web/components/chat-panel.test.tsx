import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import type { queries, within } from "@testing-library/react/pure";
import { afterAll, afterEach, beforeAll, expect, setSystemTime, test } from "bun:test";
import { startApi } from "../../server/test-support";
import { chatInput, MAX_MESSAGES, MAX_QUESTION, type ChatEvent, type ChatInput } from "../../shared/chat";
import { settled, testQueryClient } from "../test-support";

// The chat panel in the app shell, rendered in a DOM. Pets come from the real API in process; the
// chat itself is a stand-in for fetch whose answers each test writes piece by piece.

let rtl: typeof import("@testing-library/react/pure");
let AppShell: typeof import("./app-shell").AppShell;
let Markdown: typeof import("./markdown").Markdown;
let wouter: typeof import("wouter");
let memoryLocation: typeof import("wouter/memory-location").memoryLocation;
let page: ReturnType<typeof within<typeof queries>>;

const globals = globalThis as unknown as Record<string, unknown>;
const realFetch = globalThis.fetch;
let realConfirm: typeof window.confirm;

beforeAll(async () => {
  // Only the DOM comes from happy-dom; see lab-form.test.tsx.
  const native = {
    fetch,
    Request,
    Response,
    Headers,
    FormData,
    File,
    Blob,
    URL,
    AbortController,
    AbortSignal,
    ReadableStream,
    TextDecoder,
    TextEncoder,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    setImmediate,
    clearImmediate,
    queueMicrotask,
    MessageChannel,
  };
  GlobalRegistrator.register({ url: "http://whiskerfile.test/" });
  Object.assign(globalThis, native);
  rtl = await import("@testing-library/react/pure");
  realConfirm = window.confirm;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  ({ AppShell } = await import("./app-shell"));
  ({ Markdown } = await import("./markdown"));
  wouter = await import("wouter");
  ({ memoryLocation } = await import("wouter/memory-location"));
});

afterEach(async () => {
  await settled(rtl.cleanup);
  globalThis.fetch = realFetch;
  window.confirm = realConfirm;
  setSystemTime();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await GlobalRegistrator.unregister();
});

const pet = (name: string, deceasedOn: string | null = null) => ({
  name,
  species: "cat",
  breed: null,
  sex: "female",
  reproductive: "altered",
  dob: null,
  dobEstimated: false,
  coatColor: null,
  eyeColor: null,
  microchip: null,
  chipRegistryId: null,
  photoFileId: null,
  vetId: null,
  notes: null,
  deceasedOn,
});

/** One request to the chat, and the pen for its answer. */
type Asked = {
  petId: number;
  body: ChatInput;
  signal: AbortSignal;
  send: (...events: ChatEvent[]) => Promise<void>;
  end: () => Promise<void>;
};

/** Miso and Zeus, with the app shell open at `path`; `refuse` answers a question in place of a stream. */
async function open(path = "/pets/1", refuse?: () => Response | undefined) {
  setSystemTime(new Date(2026, 10, 26, 12));
  const { call } = await startApi();
  for (const name of ["Miso", "Zeus"]) await call("/api/pets", { method: "POST", body: pet(name) });
  await call("/api/pets", { method: "POST", body: pet("Pepper", "2026-06-01") });
  await call("/api/me", { method: "PATCH", body: { weightUnit: "lb", temperatureUnit: "c" } });

  const asked: Asked[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const chat = /^\/api\/pets\/(\d+)\/chat$/.exec(url);
    if (!chat) return call(url, { method: init?.method, raw: typeof init?.body === "string" ? init.body : undefined });
    const signal = init!.signal!;
    let pen!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start: (controller) => void (pen = controller) });
    signal.addEventListener("abort", () => pen.error(signal.reason));
    asked.push({
      petId: Number(chat[1]),
      // The server's own check of the body: what the panel sends must always pass it.
      body: chatInput.parse(JSON.parse(init!.body as string)),
      signal,
      send: (...events) =>
        rtl.act(async () => {
          pen.enqueue(new TextEncoder().encode(events.map((e) => `${JSON.stringify(e)}\n`).join("")));
        }),
      end: () => rtl.act(async () => pen.close()),
    });
    return refuse?.() ?? new Response(stream);
  }) as unknown as typeof fetch;

  const route = memoryLocation({ path, record: true });
  page = rtl.within(document.body);
  rtl.render(
    <QueryClientProvider client={testQueryClient()}>
      <wouter.Router hook={route.hook} searchHook={route.searchHook}>
        <AppShell>{null}</AppShell>
      </wouter.Router>
    </QueryClientProvider>,
  );
  /** Opens the panel, from the sidebar or from the phone's top bar. */
  const openPanel = async (from: "sidebar" | "phone" = "sidebar") => {
    rtl.fireEvent.click(page.getAllByRole("button", { name: "Ask about a pet" })[from === "sidebar" ? 0 : 1]!);
    const panel = rtl.within(await page.findByRole("dialog", { name: "Ask about a pet" }));
    await panel.findByRole("option", { name: "Zeus" });
    return panel;
  };
  const panel = await openPanel();
  const input = () => panel.getByLabelText<HTMLTextAreaElement>("Your question");
  const type = (text: string) => rtl.fireEvent.change(input(), { target: { value: text } });
  /** Types a question and presses Enter; resolves to the request it makes. */
  const ask = async (text: string) => {
    const before = asked.length;
    type(text);
    rtl.fireEvent.keyDown(input(), { key: "Enter" });
    await rtl.waitFor(() => expect(asked).toHaveLength(before + 1));
    return asked.at(-1)!;
  };
  const press = (name: string) => rtl.fireEvent.click(panel.getByRole("button", { name }));
  const chosen = () => panel.getByLabelText<HTMLSelectElement>("Pet").selectedOptions[0]?.text;
  const log = () => panel.getByRole("log").textContent;
  return { call, route, asked, panel, openPanel, input, type, ask, press, chosen, log };
}

const text = (value: string): ChatEvent => ({ type: "text", text: value });
const DONE: ChatEvent = { type: "done" };

test("a question goes out with the pet, the day and the units, and its answer streams in", async () => {
  const { panel, ask, log, input, chosen } = await open("/pets/2/labs");
  expect(chosen()).toBe("Zeus");
  // What an opening dialog puts the focus on.
  expect(input().hasAttribute("autofocus")).toBe(true);

  const first = await ask("  How are his kidneys?  ");
  expect(first.petId).toBe(2);
  expect(first.body).toEqual({
    messages: [{ role: "user", text: "How are his kidneys?" }],
    today: "2026-11-26",
    weightUnit: "lb",
    temperatureUnit: "c",
  });
  expect(input().value).toBe("");
  expect(panel.getByRole("status").textContent).toBe("Thinking…");

  await first.send({ type: "tool", label: "Reading lab results" });
  expect(panel.getByRole("status").textContent).toBe("Reading lab results…");
  await first.send(text("Creatinine is **2"));
  await first.send(text(".6**."));
  expect(panel.getByText("2.6").tagName).toBe("STRONG");
  expect(panel.getByRole("status").textContent).toBe("Answering…");
  // The log is what gets announced: the answer joins it whole, not letter by letter.
  expect(log()).toBe("You asked: How are his kidneys?");
  await first.send(DONE);
  expect(log()).toBe("You asked: How are his kidneys?Creatinine is 2.6.");
  expect(panel.getByRole("status").textContent).toBe("");

  const second = await ask("Since when?");
  expect(second.body.messages).toEqual([
    { role: "user", text: "How are his kidneys?" },
    { role: "assistant", text: "Creatinine is **2.6**." },
    { role: "user", text: "Since when?" },
  ]);
});

test("what is written before and after a lookup are paragraphs of their own", async () => {
  const { panel, ask } = await open();
  const { send } = await ask("How is she?");
  await send(text("Let me look."), { type: "tool", label: "Reading visits" }, text("She is well."), DONE);
  expect(panel.getByText("Let me look.").tagName).toBe("P");
  expect(panel.getByText("She is well.").tagName).toBe("P");
});

test("the conversation goes on while the panel is closed and another pet's page is open", async () => {
  const { route, panel, openPanel, ask, chosen, log, input, type } = await open("/pets/1");
  const { send, signal } = await ask("How is she?");
  type("And her");
  rtl.fireEvent.click(panel.getByRole("button", { name: "Close" }));
  expect(page.queryByRole("log")).toBeNull();
  rtl.act(() => route.navigate("/pets/2"));
  await send(text("She is well."), DONE);
  expect(signal.aborted).toBe(false);

  await openPanel("phone");
  expect(chosen()).toBe("Miso");
  expect(log()).toBe("You asked: How is she?She is well.");
  expect(input().value).toBe("And her");
});

test("the panel starts on the open page's pet until something is asked", async () => {
  const { route, panel, openPanel, chosen, press } = await open("/");
  // Two living pets, and none of their pages open: nothing is assumed.
  expect(chosen()).toBe("Choose a pet");
  expect(panel.queryByRole("list", { name: "Suggested questions" })).toBeNull();
  // A pet that has passed away isn't offered, but still has a history to ask about from its own page.
  expect(panel.getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a pet", "Miso", "Zeus"]);
  press("Close");
  rtl.act(() => route.navigate("/pets/3"));
  await openPanel();
  expect(chosen()).toBe("Pepper");
  const offered = () =>
    rtl
      .within(panel.getByRole("list", { name: "Suggested questions" }))
      .getAllByRole("button")
      .map((b) => b.textContent);
  expect(offered()).toEqual([
    "How did Pepper's weight change over time?",
    "What stands out in Pepper's latest lab results?",
  ]);

  press("Close");
  rtl.act(() => route.navigate("/pets/2/health"));
  await openPanel();
  expect(chosen()).toBe("Zeus");
  expect(offered()).toContain("Which of Zeus's vaccinations are due?");
});

test("a suggested question is asked with one press", async () => {
  const { asked, press } = await open("/pets/1");
  press("What stands out in Miso's latest lab results?");
  await rtl.waitFor(() => expect(asked).toHaveLength(1));
  expect(asked[0]!.body.messages).toEqual([{ role: "user", text: "What stands out in Miso's latest lab results?" }]);
});

test("a question is held back without a pet, when blank or too long, and while another is answered", async () => {
  const { asked, panel, input, type, ask } = await open("/");
  const enter = (init: object = {}) => rtl.fireEvent.keyDown(input(), { key: "Enter", ...init });
  type("How is she?");
  enter();
  expect(panel.getByText("Choose a pet first")).toBeTruthy();
  expect(input().value).toBe("How is she?");
  rtl.fireEvent.change(panel.getByLabelText("Pet"), { target: { value: "1" } });
  expect(panel.queryByText("Choose a pet first")).toBeNull();

  type("   ");
  enter();
  type("a".repeat(MAX_QUESTION + 5));
  enter();
  expect(panel.getByText("Too long by 5 characters")).toBeTruthy();
  // A new line, and a word being picked in an input method.
  type("How is");
  enter({ shiftKey: true });
  enter({ isComposing: true });
  expect(asked).toHaveLength(0);

  await ask("How is she?");
  type("Hello?");
  enter();
  expect(input().value).toBe("Hello?");
  expect(asked).toHaveLength(1);
});

test("Stop ends the answer and keeps what was written", async () => {
  const { panel, ask, press, log } = await open();
  const { send, signal } = await ask("How is she?");
  await send(text("She is"));
  press("Stop");
  await panel.findByText("You stopped this answer.");
  expect(signal.aborted).toBe(true);
  expect(log()).toContain("She is");
  expect(panel.queryByRole("alert")).toBeNull();
  expect(panel.queryByRole("button", { name: "Stop" })).toBeNull();
});

test("an answer that fails says why, and can be asked for again in its place", async () => {
  const { panel, asked, ask, press, log } = await open();
  await (await ask("How is she?")).send(text("Well."), DONE);
  const failed = await ask("Since when?");
  await failed.send(text("Since"), { type: "error", message: "Anthropic is overloaded" });
  expect(panel.getByRole("alert").textContent).toBe("Anthropic is overloaded");
  expect(log()).toEndWith("SinceThis answer was not finished.");

  press("Try again");
  await rtl.waitFor(() => expect(asked).toHaveLength(3));
  expect(asked[2]!.body).toEqual(failed.body);
  expect(panel.queryByRole("alert")).toBeNull();
  await asked[2]!.send(text("Since May."), DONE);
  expect(log()).toBe("You asked: How is she?Well.You asked: Since when?Since May.");
});

test("a stream that ends early or says nothing is a failure, and leaves no gap in what is sent next", async () => {
  const { panel, ask } = await open();
  const silent = await ask("How is she?");
  await silent.send(DONE);
  expect(panel.getByRole("alert").textContent).toContain("No answer came back");

  const cut = await ask("Is she well?");
  // The question that got no answer isn't sent: two in a row would be refused.
  expect(cut.body.messages).toEqual([{ role: "user", text: "Is she well?" }]);
  await cut.send(text("She"));
  await cut.end();
  expect(panel.getByRole("alert").textContent).toContain("connection was lost");
});

test("with no key the panel says so and leads to Settings", async () => {
  const { route, panel, ask } = await open("/pets/1", () =>
    Response.json({ error: "No API key is saved. Add one in Settings." }, { status: 501 }),
  );
  await ask("How is she?");
  expect((await panel.findByRole("alert")).textContent).toContain("No API key is saved. Add one in Settings.");
  const link = panel.getByRole("link", { name: "Open Settings" });
  expect(link.getAttribute("href")).toBe("/settings");
  rtl.fireEvent.click(link);
  expect(page.queryByRole("log")).toBeNull();
  expect(route.history.at(-1)).toBe("/settings");
});

test("any other refusal has no link to Settings", async () => {
  const { panel, ask } = await open("/pets/1", () => Response.json({ error: "Pet not found" }, { status: 404 }));
  await ask("How is she?");
  expect((await panel.findByRole("alert")).textContent).toBe("Pet not found");
  expect(panel.queryByRole("link")).toBeNull();
});

test("New chat and another pet each start over and end the answer being written", async () => {
  const { panel, ask, press, log } = await open();
  const first = await ask("How is she?");
  await first.send(text("She"));
  press("New chat");
  expect(first.signal.aborted).toBe(true);
  expect(log()).toBe("");
  expect(panel.queryByRole("button", { name: "New chat" })).toBeNull();

  const second = await ask("Is she well?");
  expect(second.body.messages).toHaveLength(1);
  await second.send(text("Yes."), DONE);
  rtl.fireEvent.change(panel.getByLabelText("Pet"), { target: { value: "2" } });
  expect(log()).toBe("");
  const third = await ask("How is he?");
  expect(third.petId).toBe(2);
  expect(third.body.messages).toHaveLength(1);
});

test("a chat past the limit of messages sends the latest ones and says so", async () => {
  const { panel, ask } = await open();
  const earlier = MAX_MESSAGES / 2 - 1;
  for (let i = 1; i <= earlier; i++) await (await ask(`Question ${i}`)).send(text(`Answer ${i}`), DONE);
  const note = /earliest questions are no longer sent/;
  expect(panel.queryByText(note)).toBeNull();
  const full = await ask("One more");
  expect(full.body.messages).toHaveLength(MAX_MESSAGES - 1);
  expect(full.body.messages[0]!.text).toBe("Question 1");
  await full.send(text("Yes."), DONE);
  expect(panel.getByText(note)).toBeTruthy();
  expect((await ask("And another")).body.messages[0]!.text).toBe("Question 2");
});

test("expanding keeps the pet, stream and draft, then saves and resumes a chat without mixing pets", async () => {
  const { press, route, type, ask, asked, call } = await open("/pets/2");
  const first = await ask("His weight?");
  type("What changed?");
  press("Open full chat");
  expect(route.history.at(-1)).toBe("/chat");
  expect(page.queryByRole("dialog")).toBeNull();
  const input = () => page.getByLabelText<HTMLTextAreaElement>("Your question");
  expect(input().value).toBe("What changed?");
  expect(page.getByLabelText<HTMLSelectElement>("Pet").value).toBe("2");
  await first.send(text("**4 kg**"), DONE);
  expect(await (await call("/api/chats")).json()).toEqual([]);

  const click = (name: string | RegExp) => rtl.fireEvent.click(page.getByRole("button", { name }));
  click("Save chat");
  expect(page.getByLabelText<HTMLInputElement>("Chat title").value).toBe("His weight?");
  rtl.fireEvent.change(page.getByLabelText("Chat title"), { target: { value: "Weight history" } });
  click("Save");
  await page.findByRole("button", { name: /Weight history/ });
  expect(input().value).toBe("What changed?");
  rtl.fireEvent.keyDown(input(), { key: "Enter" });
  await rtl.waitFor(() => expect(asked).toHaveLength(2));
  await asked[1]!.send(text("Stable."), DONE);
  await page.findByText("Saved to your account");

  click("New chat");
  expect(page.getByRole("log").textContent).toBe("");
  const search = page.getByRole("searchbox");
  rtl.fireEvent.change(search, { target: { value: "Miso" } });
  expect(page.getByText("No matching chats.")).toBeTruthy();
  rtl.fireEvent.change(search, { target: { value: "ZEUS" } });
  click(/Weight history/);
  await page.findByText("Stable.");
  expect(page.getByText("4 kg").tagName).toBe("STRONG");
  expect(asked).toHaveLength(2);
  rtl.fireEvent.change(input(), { target: { value: "And today?" } });
  rtl.fireEvent.keyDown(input(), { key: "Enter" });
  await rtl.waitFor(() => expect(asked).toHaveLength(3));
  expect(asked[2]!.petId).toBe(2);
  expect(asked[2]!.body.messages.map((m) => m.text)).toEqual([
    "His weight?",
    "**4 kg**",
    "What changed?",
    "Stable.",
    "And today?",
  ]);
  await asked[2]!.send(text("No new weight."), DONE);
  await page.findByText("Saved to your account");
  click("Rename chat");
  rtl.fireEvent.change(page.getByLabelText("Chat title"), { target: { value: "Weigh-ins" } });
  click("Save");
  await page.findByRole("button", { name: /Weigh-ins/ });
  click("Delete chat");
  click("Cancel");
  expect(page.getByText("Stable.")).toBeTruthy();
  click("Delete chat");
  click("Confirm delete");
  await page.findByText("No saved chats yet");
  expect(page.getByRole("log").textContent).toBe("");
  expect(await (await call("/api/chats")).json()).toEqual([]);
});

test("a saved chat about a pet that has passed away is kept out of the list, which says so", async () => {
  const { press, ask, call } = await open("/pets/3");
  await (await ask("Her last weight?")).send(text("4 kg"), DONE);
  press("Open full chat");
  rtl.fireEvent.click(page.getByRole("button", { name: "Save chat" }));
  rtl.fireEvent.click(page.getByRole("button", { name: "Save" }));
  expect(await page.findByText(/Chats about pets that have passed away are hidden/)).toBeTruthy();
  expect(page.queryByText("No saved chats yet")).toBeNull();
  expect(await (await call("/api/chats")).json()).toHaveLength(1);
});

test("a stopped follow-up is saved as partial and retry replaces it even after closing the panel", async () => {
  const { ask, press, panel, call, asked } = await open();
  await (await ask("First?")).send(text("One"), DONE);
  press("Save chat");
  press("Save");
  await panel.findByText("Saved to your account");
  const second = await ask("Next?");
  await second.send(text("Tw"));
  press("Stop");
  await panel.findByText("You stopped this answer.");
  await panel.findByText("Saved to your account");
  const saved = async () => (await call("/api/chats/1")).json();
  expect(await saved()).toMatchObject({ revision: 2, turns: [{ answer: "One" }, { answer: "Tw", state: "stopped" }] });
  press("Try again");
  await rtl.waitFor(() => expect(asked).toHaveLength(3));
  press("Close");
  await asked[2]!.send(text("Two"), DONE);
  await rtl.waitFor(async () =>
    expect(await saved()).toMatchObject({ revision: 3, turns: [{ answer: "One" }, { answer: "Two", state: "done" }] }),
  );
});

test("a competing edit leaves a follow-up readable and offers to save it separately", async () => {
  const { ask, press, panel, call } = await open();
  await (await ask("Weight?")).send(text("4 kg"), DONE);
  press("Save chat");
  press("Save");
  await panel.findByText("Saved to your account");
  const path = "/api/chats/1";
  const data = (await (await call(path)).json()) as object;
  await call(path, { method: "PUT", body: { ...data, title: "New title elsewhere" } });
  await (await ask("When?")).send(text("Last week."), DONE);
  await panel.findByText(/Changes not saved/);
  expect(panel.getByText("Last week.")).toBeTruthy();
  press("Save a copy");
  press("Save");
  await panel.findByText("Saved to your account");
  expect(await (await call(path)).json()).toMatchObject({ title: "New title elsewhere" });
  expect(await (await call("/api/chats")).json()).toHaveLength(2);
});

/** Answers every discard prompt with `answer`; the list returned grows by one with each prompt. */
function confirmWith(answer: boolean) {
  const prompts: string[] = [];
  window.confirm = (message) => {
    prompts.push(String(message));
    return answer;
  };
  return prompts;
}

test("the full page left with nothing asked frees the pet for the next page's panel", async () => {
  const { route, openPanel, press } = await open("/pets/1");
  press("Open full chat");
  expect(page.getByLabelText<HTMLSelectElement>("Pet").value).toBe("1");
  /** Leaves for `path` and opens the panel there, which is a new dialog after the full page. */
  const panelAt = async (path: string) => {
    rtl.act(() => route.navigate(path));
    const panel = await openPanel();
    return {
      chosen: panel.getByLabelText<HTMLSelectElement>("Pet").selectedOptions[0]?.text,
      press: (name: string) => rtl.fireEvent.click(panel.getByRole("button", { name })),
    };
  };
  const next = await panelAt("/pets/2");
  expect(next.chosen).toBe("Zeus");

  // Expanded with no pet chosen: none is held either.
  next.press("Close");
  const home = await panelAt("/");
  expect(home.chosen).toBe("Choose a pet");
  home.press("Open full chat");
  expect((await panelAt("/pets/1")).chosen).toBe("Miso");
});

test("discarding a draft or an unsaved chat asks first, and declining keeps both", async () => {
  const { ask, type, press, input, log } = await open();
  await (await ask("How is she?")).send(text("Well."), DONE);
  const declined = confirmWith(false);
  type("And her");
  press("New chat");
  expect(declined).toEqual(["Discard your unsaved messages?"]);
  expect(log()).toContain("Well.");
  expect(input().value).toBe("And her");

  // In the full page a temporary chat is protected even with no draft.
  type("");
  press("Open full chat");
  const newChat = () => rtl.fireEvent.click(page.getByRole("button", { name: "New chat" }));
  newChat();
  expect(declined).toHaveLength(2);
  expect(page.getByRole("log").textContent).toContain("Well.");
  rtl.fireEvent.change(page.getByLabelText("Pet"), { target: { value: "2" } });
  expect(declined).toHaveLength(3);
  expect(page.getByRole("log").textContent).toContain("Well.");

  const accepted = confirmWith(true);
  newChat();
  expect(accepted).toHaveLength(1);
  expect(page.getByRole("log").textContent).toBe("");
});

test("a saved chat whose follow-up could not be saved is not left without asking", async () => {
  const { ask, press, panel, call } = await open();
  await (await ask("Weight?")).send(text("4 kg"), DONE);
  press("Save chat");
  press("Save");
  await panel.findByText("Saved to your account");
  const data = (await (await call("/api/chats/1")).json()) as object;
  await call("/api/chats/1", { method: "PUT", body: { ...data, title: "New title elsewhere" } });
  await (await ask("When?")).send(text("Last week."), DONE);
  await panel.findByText(/Changes not saved/);

  const declined = confirmWith(false);
  press("New chat");
  expect(declined).toHaveLength(1);
  expect(panel.getByText("Last week.")).toBeTruthy();
  confirmWith(true);
  press("New chat");
  expect(panel.getByRole("log").textContent).toBe("");
});

test("a failed follow-up is saved as unfinished and can be asked again after resuming", async () => {
  const { ask, press, panel, call, asked } = await open();
  await (await ask("First?")).send(text("One"), DONE);
  press("Save chat");
  press("Save");
  await panel.findByText("Saved to your account");
  await (await ask("Next?")).send({ type: "error", message: "Anthropic is overloaded" });
  expect(panel.getByRole("alert").textContent).toBe("Anthropic is overloaded");
  await rtl.waitFor(async () =>
    expect(await (await call("/api/chats/1")).json()).toMatchObject({
      revision: 2,
      turns: [{ answer: "One" }, { question: "Next?", answer: "", state: "failed" }],
    }),
  );
  await panel.findByText("Saved to your account");

  press("Open full chat");
  rtl.fireEvent.click(page.getByRole("button", { name: "New chat" }));
  rtl.fireEvent.click(await page.findByRole("button", { name: /First\?/ }));
  // The provider's error is not saved; the turn still reads as unfinished.
  await page.findByText("This answer was not finished.");
  expect(page.queryByRole("alert")).toBeNull();
  rtl.fireEvent.click(page.getByRole("button", { name: "Try again" }));
  await rtl.waitFor(() => expect(asked).toHaveLength(3));
  expect(asked[2]!.body.messages.map((m) => m.text)).toEqual(["First?", "One", "Next?"]);
});

test("a question typed while a saved chat loads is kept", async () => {
  const { ask, press, panel } = await open();
  await (await ask("Weight?")).send(text("4 kg"), DONE);
  press("Save chat");
  press("Save");
  await panel.findByText("Saved to your account");
  press("Open full chat");
  rtl.fireEvent.click(page.getByRole("button", { name: "New chat" }));
  rtl.fireEvent.click(
    rtl.within(await page.findByRole("list", { name: "Choose a pet" })).getByRole("button", { name: /Zeus/ }),
  );

  // The saved chat's own request waits until the test lets it through.
  const inner = globalThis.fetch;
  let release!: () => void;
  const held = new Promise<void>((resolve) => void (release = resolve));
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (url === "/api/chats/1") await held;
    return inner(url, init);
  }) as unknown as typeof fetch;

  rtl.fireEvent.click(page.getByRole("button", { name: /Weight\?/ }));
  const input = () => page.getByLabelText<HTMLTextAreaElement>("Your question");
  rtl.fireEvent.change(input(), { target: { value: "And today?" } });
  await rtl.act(async () => release());
  await page.findByText("4 kg");
  expect(input().value).toBe("And today?");
});

test("an answer can't load or link to anything, or bring in HTML; its text stays", () => {
  const { container } = rtl.render(
    <Markdown
      text={[
        "See [the report](https://evil.example/?d=1), <https://evil.example/2> and www.evil.example.",
        "![a chart](https://evil.example/x.png) ![by name][pic] [ref][pic]",
        '<img src="https://evil.example/y.png"><script>alert(1)</script><a href="https://evil.example">here</a>',
        "[run](javascript:alert(1)) and a note[^1]",
        "[pic]: https://evil.example/z.png",
        "[^1]: The [note](https://evil.example/n)",
      ].join("\n\n")}
    />,
  );
  expect(container.querySelector("a, img, script, iframe, style, link, form, [href], [src], [style]")).toBeNull();
  for (const kept of ["the report", "a chart", "by name", "run", "The note", "<script>alert(1)</script>"]) {
    expect(container.textContent).toContain(kept);
  }
});

test("an answer's tables, lists and headings are shown as such, and one tilde strikes nothing through", () => {
  const { container } = rtl.render(
    <Markdown
      text={
        "# Kidneys\n\n| Date | Creatinine |\n|---|---|\n| Nov 3 | 2.6 |\n\n- one\n- two\n\nFrom 4~5 kg to 6~7 kg, ~~not 8~~"
      }
    />,
  );
  const shown = rtl.within(container);
  expect(shown.getByRole("heading", { level: 3 }).textContent).toBe("Kidneys");
  expect(shown.getByRole("cell", { name: "2.6" })).toBeTruthy();
  expect(shown.getAllByRole("listitem")).toHaveLength(2);
  expect([...container.querySelectorAll("del")].map((d) => d.textContent)).toEqual(["not 8"]);
});
