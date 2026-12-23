import { expect, spyOn, test } from "bun:test";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { AI_PROVIDERS, DEFAULT_PROMPT, type AiSettings } from "../../shared/ai";
import { saveKey, readKeys } from "../ai/keys";
import { AiError, type ConnectAi } from "../ai/provider";
import { loadAi, NO_KEY } from "../ai/settings";
import { fakeAi, startApi } from "../test-support";

const OPENAI_KEY = "sk-openai-0123456789-wxyz";
const CHOICE = { provider: "openai", model: "gpt-6.3-astra", effort: "low", prompt: null };

const put = (body: unknown) => ({ method: "PUT", body });
const settingsOf = async (res: Response | Promise<Response>) => (await (await res).json()) as AiSettings;
const fieldsOf = async (res: Response | Promise<Response>) =>
  ((await (await res).json()) as { fields: Record<string, string> }).fields;

test("until something is saved, everything is at its default and no provider has a key", async () => {
  const { call, ctx } = await startApi();
  expect(await settingsOf(call("/api/ai/settings"))).toEqual({
    provider: "anthropic",
    providers: {
      anthropic: { model: "claude-opus-5-6", effort: "high", key: null },
      openai: { model: "gpt-6.3-astra", effort: "high", key: null },
    },
    prompt: null,
  });
  expect(await loadAi(ctx)).toBeNull();
});

test("each provider keeps its own model and effort when the household switches", async () => {
  const { call } = await startApi();
  await call("/api/ai/settings", put({ ...CHOICE, provider: "anthropic", model: " claude-x ", effort: "max" }));
  const switched = await settingsOf(call("/api/ai/settings", put(CHOICE)));
  expect(switched.provider).toBe("openai");
  expect(switched.providers.openai).toMatchObject({ model: "gpt-6.3-astra", effort: "low" });
  expect(switched.providers.anthropic).toMatchObject({ model: "claude-x", effort: "max" });
  expect(await settingsOf(call("/api/ai/settings"))).toEqual(switched);
});

test("a prompt that is empty or the default follows the default; any other is kept", async () => {
  const { call, ctx } = await startApi({ connectAi: fakeAi({}), envKeys: { openai: OPENAI_KEY } });
  const save = async (prompt: string | null) =>
    (await settingsOf(call("/api/ai/settings", put({ ...CHOICE, prompt })))).prompt;
  expect(await save("Answer in Dutch. ")).toBe("Answer in Dutch.");
  expect((await loadAi(ctx))!.settings.prompt).toBe("Answer in Dutch.");
  for (const prompt of [null, "  ", DEFAULT_PROMPT]) expect(await save(prompt)).toBeNull();
  expect((await loadAi(ctx))!.settings.prompt).toBe(DEFAULT_PROMPT);
});

test("settings the provider can't take are refused by field", async () => {
  const { call } = await startApi();
  const bad = await call("/api/ai/settings", put({ ...CHOICE, model: "two words", prompt: "x".repeat(20_001) }));
  expect(bad.status).toBe(400);
  expect(Object.keys(await fieldsOf(bad)).sort()).toEqual(["model", "prompt"]);
  // Only OpenAI has "none".
  const effort = await call("/api/ai/settings", put({ ...CHOICE, provider: "anthropic", effort: "none" }));
  expect(await fieldsOf(effort)).toEqual({ effort: "Choose an effort from the list" });
  expect((await call("/api/ai/settings", put({ ...CHOICE, provider: "other" }))).status).toBe(400);
});

test("a saved key wins over the environment's, and only its last 4 characters are ever sent back", async () => {
  const used: string[] = [];
  const connectAi: ConnectAi = (options) => {
    used.push(options.apiKey);
    return fakeAi({})(options);
  };
  const { call, ctx } = await startApi({ connectAi, envKeys: { anthropic: "", openai: "sk-environment-0123456789" } });
  await call("/api/ai/settings", put(CHOICE));
  const key = async (res: Response | Promise<Response>) => (await settingsOf(res)).providers.openai.key;
  expect(await key(call("/api/ai/settings"))).toEqual({ source: "environment", last4: "6789" });

  const saved = await call("/api/ai/keys/openai", put({ key: `  ${OPENAI_KEY}\n` }));
  const text = await saved.text();
  expect(JSON.parse(text)).toMatchObject({ providers: { openai: { key: { source: "settings", last4: "wxyz" } } } });
  expect(text + (await (await call("/api/ai/settings")).text())).not.toContain(OPENAI_KEY.slice(0, 20));
  await loadAi(ctx);

  // Applied at once, and removing it goes back to the environment's.
  expect(await key(call("/api/ai/keys/openai", { method: "DELETE" }))).toEqual({
    source: "environment",
    last4: "6789",
  });
  await loadAi(ctx);
  expect(used).toEqual([OPENAI_KEY, "sk-environment-0123456789"]);
});

test("the saved keys are in one file that only the app's user can read, apart from the database", async () => {
  const { call, dataDir, ctx } = await startApi();
  await call("/api/ai/keys/openai", put({ key: OPENAI_KEY }));
  await call("/api/ai/keys/anthropic", put({ key: "sk-ant-0123456789-abcd" }));
  expect(await readdir(dataDir)).toEqual(["ai-keys.json"]);
  expect((await stat(join(dataDir, "ai-keys.json"))).mode & 0o777).toBe(0o600);
  expect(readKeys(dataDir)).toEqual({ openai: OPENAI_KEY, anthropic: "sk-ant-0123456789-abcd" });
  expect(Buffer.from(ctx.sqlite.serialize()).includes(OPENAI_KEY)).toBe(false);
});

test("a damaged key file reads as no keys, and entering one again repairs it", async () => {
  const { dataDir } = await startApi();
  await Bun.write(join(dataDir, "ai-keys.json"), '{"openai":"sk-op');
  expect(readKeys(dataDir)).toEqual({});
  saveKey(dataDir, "openai", OPENAI_KEY);
  expect(readKeys(dataDir)).toEqual({ openai: OPENAI_KEY });
});

test("a key that can't be one is refused, without repeating it", async () => {
  const { call, dataDir } = await startApi();
  for (const key of ["", "short", `${OPENAI_KEY} ${OPENAI_KEY}`, `${OPENAI_KEY}\u0000`, `“${OPENAI_KEY}”`]) {
    const res = await call("/api/ai/keys/openai", put({ key }));
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("wxyz");
  }
  expect(readKeys(dataDir)).toEqual({});
  for (const init of [put({ key: OPENAI_KEY }), { method: "DELETE" }]) {
    expect((await call("/api/ai/keys/toString", init)).status).toBe(404);
  }
});

test("the models come from the provider asked about, with its own key", async () => {
  const connectAi: ConnectAi = (options) =>
    fakeAi({ listModels: async () => [`${options.provider}:${options.apiKey}`] })(options);
  const { call, timeouts } = await startApi({ connectAi, envKeys: { anthropic: "", openai: OPENAI_KEY } });
  // Anthropic is the chosen provider; a key for OpenAI can still be tried first.
  expect(await (await call("/api/ai/models/openai")).json()).toEqual([`openai:${OPENAI_KEY}`]);
  expect(timeouts).toEqual([20]);
  const none = await call("/api/ai/models/anthropic");
  expect([none.status, await none.json()]).toEqual([501, { error: NO_KEY }]);
  expect((await call("/api/ai/models/other")).status).toBe(404);
});

test("each provider is used with the model and effort saved for it", async () => {
  const used: object[] = [];
  const connectAi: ConnectAi = (options) => {
    used.push(options);
    return fakeAi({ listModels: async () => [] })(options);
  };
  const ANTHROPIC_KEY = "sk-ant-0123456789-abcd";
  const envKeys = { anthropic: ANTHROPIC_KEY, openai: OPENAI_KEY };
  const { call, ctx } = await startApi({ connectAi, envKeys });
  const openai = { provider: "openai", model: "gpt-x", effort: "none" };
  const anthropic = { provider: "anthropic", model: "claude-x", effort: "max" };

  await call("/api/ai/settings", put({ ...openai, prompt: null }));
  expect((await loadAi(ctx))!.settings).toMatchObject(openai);
  await call("/api/ai/settings", put({ ...anthropic, prompt: null }));
  expect((await loadAi(ctx))!.settings).toMatchObject(anthropic);
  // The one that isn't chosen, with its own.
  await call("/api/ai/models/openai");
  expect(used).toEqual([
    { ...openai, apiKey: OPENAI_KEY },
    { ...anthropic, apiKey: ANTHROPIC_KEY },
    { ...openai, apiKey: OPENAI_KEY },
  ]);
});

test("a refused key is the provider's message; an unexpected failure logs only its kind", async () => {
  const failures = [new AiError("OpenAI refused the API key.", 502), new RangeError(`bad ${OPENAI_KEY}`)];
  const { call } = await startApi({
    connectAi: fakeAi({
      listModels: async () => {
        throw failures.shift();
      },
    }),
    envKeys: Object.fromEntries(AI_PROVIDERS.map((p) => [p, OPENAI_KEY])),
  });
  const refused = await call("/api/ai/models/openai");
  expect([refused.status, await refused.json()]).toEqual([502, { error: "OpenAI refused the API key." }]);
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    const failed = await call("/api/ai/models/openai");
    expect([failed.status, await failed.json()]).toEqual([500, { error: "Listing the models failed" }]);
    expect(logged.mock.calls).toEqual([["Listing the models failed:", "RangeError"]]);
  } finally {
    logged.mockRestore();
  }
});
