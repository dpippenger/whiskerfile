import { eq } from "drizzle-orm";
import type { z } from "zod";
import {
  AI_PROVIDERS,
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  DEFAULT_PROMPT,
  type AiKey,
  type AiProvider,
  type AiSettings,
  type aiSettingsInput,
} from "../../shared/ai";
import type { Db } from "../db";
import { aiSettings } from "../db/schema";
import type { AppContext } from "../http";
import { readKeys } from "./keys";
import type { AiClient } from "./provider";

/** The answer to a request that needs a provider when there is no key for it. */
export const NO_KEY = "This needs an API key for your AI provider. Add one in Settings.";

const byProvider = <T>(value: (provider: AiProvider) => T) =>
  Object.fromEntries(AI_PROVIDERS.map((provider) => [provider, value(provider)])) as Record<AiProvider, T>;

const storedRow = (db: Db) => db.select().from(aiSettings).where(eq(aiSettings.id, 1)).get();

/** What is stored, with the defaults for everything never saved. */
function stored(db: Db) {
  const row = storedRow(db);
  return {
    provider: row?.provider ?? "anthropic",
    models: byProvider((p) => row?.models[p] ?? { model: DEFAULT_MODEL[p], effort: DEFAULT_EFFORT }),
    prompt: row?.prompt ?? null,
  };
}

type Source = Pick<AppContext, "dataDir" | "envKeys">;

/** The key in use for a provider: the one saved in Settings, else the environment's. */
function keyFor({ dataDir, envKeys }: Source, provider: AiProvider) {
  const saved = readKeys(dataDir)[provider];
  if (saved) return { key: saved, source: "settings" as const };
  return envKeys[provider] ? { key: envKeys[provider], source: "environment" as const } : null;
}

/** The settings as the browser may see them: of a key, only its source and last 4 characters. */
export function publicSettings(ctx: AppContext): AiSettings {
  const { provider, models, prompt } = stored(ctx.db);
  const shown = (p: AiProvider): AiKey | null => {
    const key = keyFor(ctx, p);
    return key && { source: key.source, last4: key.key.slice(-4) };
  };
  return { provider, providers: byProvider((p) => ({ ...models[p], key: shown(p) })), prompt };
}

/** Saves the provider with its model and effort, and the prompt; the other provider keeps its own. */
export function saveSettings(db: Db, { provider, model, effort, prompt }: z.output<typeof aiSettingsInput>) {
  const values = { provider, models: { ...storedRow(db)?.models, [provider]: { model, effort } }, prompt };
  db.insert(aiSettings)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: aiSettings.id, set: values })
    .run();
}

/** A client for one provider, whether or not it is the chosen one; null without a key. */
export function clientFor(ctx: AppContext, provider: AiProvider): AiClient | null {
  const key = keyFor(ctx, provider);
  return key && ctx.connectAi({ provider, ...stored(ctx.db).models[provider], apiKey: key.key });
}

/**
 * The household's AI provider, ready to use, with the settings it was made
 * from; null when the chosen provider has no key. Read on every request, so a
 * change in Settings applies at once.
 */
export async function loadAi(ctx: AppContext) {
  const { provider, models, prompt } = stored(ctx.db);
  const client = clientFor(ctx, provider);
  return client && { settings: { provider, ...models[provider], prompt: prompt ?? DEFAULT_PROMPT }, client };
}
