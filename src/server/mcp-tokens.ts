import { eq, getTableColumns } from "drizzle-orm";
import type { Db } from "./db";
import { mcpTokens, users, type User } from "./db/schema";

// The tokens a household makes in Settings for its AI agents. A token is 32
// random bytes, so a plain SHA-256 of it can't be guessed back.

const PREFIX = "wf_";

/** How often a token's last use is written down, so a busy agent isn't a write on every call. */
const LAST_USED_STEP_MS = 60_000;

const hashOf = (token: string) => new Bun.CryptoHasher("sha256").update(token).digest("hex");

/** A new token with what is stored of it. The token itself is never stored. */
export function newToken(): { token: string; hash: string; last4: string } {
  const token = PREFIX + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  return { token, hash: hashOf(token), last4: token.slice(-4) };
}

/** The owner of a token, or null when it was never made or has been revoked. Notes when it was used. */
export function tokenUser(db: Db, token: string, now = Date.now()): User | null {
  const row = db
    .select({ id: mcpTokens.id, lastUsedAt: mcpTokens.lastUsedAt, user: getTableColumns(users) })
    .from(mcpTokens)
    .innerJoin(users, eq(users.id, mcpTokens.userId))
    .where(eq(mcpTokens.hash, hashOf(token)))
    .get();
  if (!row) return null;
  if (row.lastUsedAt === null || now - row.lastUsedAt >= LAST_USED_STEP_MS) {
    db.update(mcpTokens).set({ lastUsedAt: now }).where(eq(mcpTokens.id, row.id)).run();
  }
  return row.user;
}
