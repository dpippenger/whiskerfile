import { eq } from "drizzle-orm";
import { jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Db } from "./db";
import { users, type User } from "./db/schema";
import { tokenUser } from "./mcp-tokens";

export type AuthOptions = { mode: "dev" } | { mode: "access"; keys: JWTVerifyGetKey; issuer: string; audience: string };

const DEV_EMAIL = "dev@localhost";

/** The claims of a request's Cloudflare Access token, or null when it carries no valid one. */
async function accessClaims(req: Request, options: Extract<AuthOptions, { mode: "access" }>) {
  const token = req.headers.get("cf-access-jwt-assertion");
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, options.keys, { issuer: options.issuer, audience: options.audience });
    return payload;
  } catch {
    return null;
  }
}

const filled = (claim: unknown): claim is string => typeof claim === "string" && claim !== "";

/**
 * Resolves the signed-in user for a request, or null when it carries no valid
 * Cloudflare Access token. Users are created on their first valid request:
 * who may reach the app at all is decided by the Access policy.
 */
export function createAuthenticator(db: Db, options: AuthOptions) {
  return async function authenticate(req: Request): Promise<User | null> {
    let email = DEV_EMAIL;
    if (options.mode === "access") {
      const claims = await accessClaims(req, options);
      // A service token has no email: it is nobody in the household, so it signs nobody in.
      if (!filled(claims?.email)) return null;
      email = claims.email.toLowerCase();
    }

    const existing = db.select().from(users).where(eq(users.email, email)).get();
    if (existing) return existing;
    return db
      .insert(users)
      .values({ email, name: email.split("@")[0]!, createdAt: Date.now() })
      .onConflictDoUpdate({ target: users.email, set: { email } })
      .returning()
      .get();
  };
}

export type Authenticate = ReturnType<typeof createAuthenticator>;

/**
 * Resolves the user of a request to the MCP server. It must come through
 * Cloudflare Access, as a person or as an Access service token (which has a
 * `common_name` and no email), and carry one of the app's own tokens: the
 * first keeps the records unreachable from outside, the second says whose name
 * goes on what is added. In dev mode there is no Access token to check.
 */
export function createMcpAuthenticator(db: Db, options: AuthOptions): Authenticate {
  return async (req) => {
    if (options.mode === "access") {
      const claims = await accessClaims(req, options);
      if (!filled(claims?.email) && !filled(claims?.common_name)) return null;
    }
    const [, token] = /^Bearer (\S+)$/i.exec(req.headers.get("authorization") ?? "") ?? [];
    return token ? tokenUser(db, token) : null;
  };
}
