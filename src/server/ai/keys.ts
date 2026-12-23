import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AI_PROVIDERS, type AiProvider } from "../../shared/ai";

// API keys saved in Settings. They are kept in a file of their own instead of
// the database, because every member of the household can download a snapshot
// of that; the backup copies only the database and the uploads. Reads and
// writes are synchronous, so two saves at once can't lose each other's key.

const keysPath = (dataDir: string) => join(dataDir, "ai-keys.json");

export type SavedKeys = Partial<Record<AiProvider, string>>;

/** The saved keys. A damaged file counts as empty, so entering a key again repairs it. */
export function readKeys(dataDir: string): SavedKeys {
  let text: string;
  try {
    text = readFileSync(keysPath(dataDir), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
  const keys: SavedKeys = {};
  try {
    const saved = JSON.parse(text) as SavedKeys;
    for (const provider of AI_PROVIDERS) if (typeof saved[provider] === "string") keys[provider] = saved[provider];
  } catch {
    // Not rethrown: the parser's message can quote the file, and with it a key.
  }
  return keys;
}

/** Saves a provider's key, or forgets it when `key` is undefined. Only the app's own user can read the file. */
export function saveKey(dataDir: string, provider: AiProvider, key: string | undefined) {
  const keys = { ...readKeys(dataDir), [provider]: key };
  const partial = `${keysPath(dataDir)}.partial`;
  mkdirSync(dataDir, { recursive: true });
  // A file left by a cut-off write would keep its own mode.
  rmSync(partial, { force: true });
  writeFileSync(partial, JSON.stringify(keys), { mode: 0o600, flush: true });
  renameSync(partial, keysPath(dataDir));
}
