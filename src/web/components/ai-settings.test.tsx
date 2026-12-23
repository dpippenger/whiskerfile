import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import type { queries, within } from "@testing-library/react/pure";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { readKeys } from "../../server/ai/keys";
import { AiError } from "../../server/ai/provider";
import { fakeAi, startApi } from "../../server/test-support";
import { DEFAULT_PROMPT, type AiProvider, type AiSettings } from "../../shared/ai";
import { settled, testQueryClient } from "../test-support";

// The AI provider card rendered in a DOM and wired to the real API in process;
// only the providers themselves are a stand-in.

let rtl: typeof import("@testing-library/react/pure");
let AiProviderSettings: typeof import("./ai-settings").AiProviderSettings;
let page: ReturnType<typeof within<typeof queries>>;

const globals = globalThis as unknown as Record<string, unknown>;
const realFetch = globalThis.fetch;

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
  ({ AiProviderSettings } = await import("./ai-settings"));
});

afterEach(async () => {
  // Before the stand-ins go, and before the DOM does after the last test.
  await settled(rtl.cleanup);
  globalThis.fetch = realFetch;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await GlobalRegistrator.unregister();
});

const GOOD_KEY = "sk-good-0123456789-wxyz";
const BAD_KEY = "sk-revoked-0123456789-abcd";

/** The card, with a provider that lists its models for every key but BAD_KEY. */
async function open(envKeys: Partial<Record<AiProvider, string>> = {}) {
  const api = await startApi({
    connectAi: (options) =>
      fakeAi({
        listModels: async () => {
          if (options.apiKey === BAD_KEY) throw new AiError("The provider refused the API key.", 502);
          return [`${options.provider}-newest`];
        },
      })(options),
    envKeys: { anthropic: "", ...envKeys },
  });
  const sent: string[] = [];
  globalThis.fetch = ((path: string, init?: RequestInit) => {
    sent.push(`${init?.method} ${path}`);
    return api.call(path, {
      method: init?.method,
      ...(typeof init?.body === "string" ? { raw: init.body } : {}),
    });
  }) as unknown as typeof fetch;
  page = rtl.within(document.body);
  const { container } = rtl.render(
    <QueryClientProvider client={testQueryClient()}>
      <AiProviderSettings />
    </QueryClientProvider>,
  );
  await page.findByRole("heading", { name: "AI provider" });
  const field = (label: string) => page.getByLabelText(label) as HTMLInputElement;
  const set = (label: string, value: string) => rtl.fireEvent.change(field(label), { target: { value } });
  /** Presses a button once it can be pressed: the buttons are disabled while the last action settles. */
  const press = async (name: string) => {
    const button = () => page.getByRole("button", { name }) as HTMLButtonElement;
    await rtl.waitFor(() => expect(button().disabled).toBe(false));
    rtl.fireEvent.click(button());
  };
  const stored = async () => (await (await api.call("/api/ai/settings")).json()) as AiSettings;
  const suggestions = () => [...container.querySelectorAll<HTMLOptionElement>("#ai-models option")].map((o) => o.value);
  return { ...api, container, sent, field, set, press, stored, suggestions };
}

test("choosing a provider and pasting its key are saved together, and the key isn't shown again", async () => {
  const card = await open();
  expect(page.getByText("There is no key for Anthropic yet, so nothing can be read with it.")).toBeTruthy();
  // Nothing to save, and no provider asked, until something is entered.
  expect((page.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  expect(card.sent).toEqual(["GET /api/ai/settings"]);

  card.set("Provider", "openai");
  expect(card.field("Model").value).toBe("gpt-6.3-astra");
  expect(page.getByText(/are sent to OpenAI's API and billed/)).toBeTruthy();
  expect(card.field("API key").type).toBe("password");
  card.set("API key", ` ${GOOD_KEY} `);
  card.set("Model", "gpt-next");
  card.set("Effort", "none");
  await card.press("Save");
  await page.findByText("Saved.");

  expect(readKeys(card.dataDir)).toEqual({ openai: GOOD_KEY });
  const saved = await card.stored();
  expect(saved.provider).toBe("openai");
  expect(saved.providers.openai).toMatchObject({ model: "gpt-next", effort: "none" });
  expect(card.field("API key").value).toBe("");
  expect(page.getByText(/^A key ending in/).textContent).toBe("A key ending in wxyz is saved.");
  // Suggestions come from the provider, with the new key.
  await rtl.waitFor(() => expect(card.suggestions()).toEqual(["openai-newest"]));
});

test("a key the provider refuses says so beside it, and removing it falls back to the server's", async () => {
  const card = await open({ anthropic: GOOD_KEY });
  await rtl.waitFor(() => expect(card.suggestions()).toEqual(["anthropic-newest"]));
  expect(page.getByText(/^Using/).textContent).toBe(
    "Using ANTHROPIC_API_KEY from the server, ending in wxyz. A key saved here is used instead.",
  );
  expect(page.queryByRole("button", { name: "Remove key" })).toBeNull();

  card.set("API key", BAD_KEY);
  await card.press("Save");
  await page.findByText("The provider refused the API key.");
  // Asked once: a refused key isn't tried again and again.
  expect(card.sent.filter((s) => s.endsWith("/models/anthropic"))).toHaveLength(2);

  await card.press("Remove key");
  await page.findByText(/^Using/);
  expect(page.queryByText("The provider refused the API key.")).toBeNull();
  expect(readKeys(card.dataDir)).toEqual({});
});

test("a refused key replaced by one that ends the same is tried afresh", async () => {
  const card = await open();
  card.set("API key", BAD_KEY);
  await card.press("Save");
  await page.findByText("The provider refused the API key.");

  card.set("API key", `sk-good-9876543210-${BAD_KEY.slice(-4)}`);
  await card.press("Save");
  await rtl.waitFor(() => expect(card.suggestions()).toEqual(["anthropic-newest"]));
  expect(page.queryByText("The provider refused the API key.")).toBeNull();
  // Once for each key.
  expect(card.sent.filter((s) => s.endsWith("/models/anthropic"))).toHaveLength(2);

  // Removed, then the refused one again: nothing of the good one is left.
  await card.press("Remove key");
  await page.findByText(/^There is no key for Anthropic/);
  card.set("API key", BAD_KEY);
  await card.press("Save");
  await page.findByText("The provider refused the API key.");
  expect(card.suggestions()).toEqual([]);
});

test("a key that can't be one, or no model, is pointed out and nothing is saved", async () => {
  const card = await open();
  card.set("API key", "sk- with spaces in it, too long");
  card.set("Model", " ");
  await card.press("Save");
  expect(page.getByText("An API key has no spaces or special characters")).toBeTruthy();
  expect(page.getByText("Enter a model")).toBeTruthy();
  expect(card.sent).toEqual(["GET /api/ai/settings"]);
});

test("a key typed for one provider is dropped when another is chosen", async () => {
  const card = await open();
  card.set("API key", GOOD_KEY);
  card.set("Provider", "openai");
  expect(card.field("API key").value).toBe("");
});

test("the instructions start as the default and can be reset to it", async () => {
  const card = await open();
  const prompt = "Assistant's instructions";
  expect(card.field(prompt).value).toBe(DEFAULT_PROMPT);
  expect(page.queryByRole("button", { name: "Reset to default" })).toBeNull();

  card.set(prompt, "Answer in Dutch.");
  await card.press("Save");
  await page.findByText("Saved.");
  expect((await card.stored()).prompt).toBe("Answer in Dutch.");

  await card.press("Reset to default");
  expect(card.field(prompt).value).toBe(DEFAULT_PROMPT);
  await card.press("Save");
  await page.findByText("Saved.");
  expect((await card.stored()).prompt).toBeNull();
});
