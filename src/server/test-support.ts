import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AiProvider } from "../shared/ai";
import type { AiClient, ConnectAi } from "./ai/provider";
import { apiRoutes } from "./app";
import { createAuthenticator, createMcpAuthenticator, type AuthOptions } from "./auth";
import { openDb } from "./db";
import { mcpRoutes } from "./mcp";
import type { PushTarget, SendPush } from "./push";
import type { RenderPdf } from "./report/pdf";
import type { PushMessage } from "../shared/reminders";

export const ISSUER = "https://team.cloudflareaccess.com";
export const AUDIENCE = "aud-tag";
/** Stands in for the VAPID public key; the fake sender signs nothing. */
export const PUSH_PUBLIC_KEY =
  "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";

type Handler = (req: Request, server: unknown) => Response | Promise<Response>;
type Route = Response | Handler | Partial<Record<string, Handler>>;

const match = (pattern: string, path: string): Record<string, string> | null => {
  if (pattern.endsWith("/*")) return path.startsWith(pattern.slice(0, -1)) ? {} : null;
  const want = pattern.split("/");
  const got = path.split("/");
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of want.entries()) {
    if (part.startsWith(":")) params[part.slice(1)] = decodeURIComponent(got[i]!);
    else if (part !== got[i]) return null;
  }
  return params;
};

// Bun prefers exact paths, then paths with parameters, then wildcards.
const rank = (pattern: string) => (pattern.endsWith("/*") ? 2 : pattern.includes("/:") ? 1 : 0);

/** The only part of Bun's server object a handler uses. */
type FakeServer = { timeout: (req: Request, seconds: number) => void };
const fakeServer: FakeServer = { timeout: () => {} };

/**
 * Dispatches a request through a Bun `routes` table in process, the way
 * Bun.serve would, without opening a listener: method dispatch, path
 * parameters and wildcard fallbacks behave as in the server.
 */
export async function dispatch(routes: object, req: Request, server: FakeServer = fakeServer): Promise<Response> {
  // Handlers are typed for Bun's request; the one built here carries the same params.
  const table = routes as unknown as Record<string, Route>;
  const path = new URL(req.url).pathname;
  const patterns = Object.keys(table).sort((a, b) => rank(a) - rank(b));
  for (const pattern of patterns) {
    const params = match(pattern, path);
    if (!params) continue;
    const route = table[pattern]!;
    const handler =
      route instanceof Response ? () => route.clone() : typeof route === "function" ? route : route[req.method];
    if (!handler) return new Response("Method not allowed", { status: 405 });
    return handler(Object.assign(req, { params }), server);
  }
  return new Response("Not found", { status: 404 });
}

/** An AI provider that does only what the test gives it; anything else asked of it fails the test. */
export const fakeAi =
  (client: Partial<AiClient>): ConnectAi =>
  () => {
    const unexpected = async () => {
      throw new Error("The test's AI provider doesn't do this");
    };
    // oxlint-disable-next-line require-yield -- a chat answers piece by piece; this one only fails.
    const chat = async function* () {
      await unexpected();
    };
    return { readLab: unexpected, listModels: unexpected, chat, ...client };
  };

/**
 * The API with an in-memory database and a local Access signing key, called
 * in process through its route table (see dispatch). No push service is ever
 * called: each notification lands in `pushed`, answered with `pushStatus`'s
 * reply for that device (201, as a push service accepts one, unless set).
 * Neither is an AI provider: `connectAi` stands in for them (see fakeAi) and
 * comes with an Anthropic key in the environment unless `envKeys` says
 * otherwise; without it, no provider has a key.
 */
export async function startApi(
  opts: {
    renderPdf?: RenderPdf;
    connectAi?: ConnectAi;
    envKeys?: Partial<Record<AiProvider, string>>;
    pushStatus?: (device: PushTarget) => number | Promise<number>;
  } = {},
) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  const { sqlite, db } = openDb(":memory:");
  const auth: AuthOptions = {
    mode: "access",
    issuer: ISSUER,
    audience: AUDIENCE,
    keys: createLocalJWKSet({ keys: [await exportJWK(publicKey)] }),
  };
  const root = await mkdtemp(join(tmpdir(), "whiskerfile-api-"));
  const dataDir = join(root, "data");
  const pushed: { endpoint: string; message: PushMessage; ownerEmail: string }[] = [];
  const send: SendPush = async (device, message, ownerEmail) => {
    const status = (await opts.pushStatus?.(device)) ?? 201;
    // 0 stands for a push service that cannot be reached.
    if (status === 0) throw new Error("Unable to connect");
    if (status < 300) pushed.push({ endpoint: device.endpoint, message, ownerEmail });
    return status;
  };
  const ctx = {
    sqlite,
    db,
    dataDir,
    backupDir: join(root, "backups"),
    renderPdf: opts.renderPdf,
    connectAi: opts.connectAi ?? fakeAi({}),
    envKeys: { anthropic: opts.connectAi ? "anthropic-test-key" : "", openai: "", ...opts.envKeys },
    push: { publicKey: PUSH_PUBLIC_KEY, send },
  };
  const routes = {
    ...apiRoutes(ctx, createAuthenticator(db, auth)),
    ...mcpRoutes(ctx, createMcpAuthenticator(db, auth)),
  };

  const token = (
    claims: Record<string, unknown>,
    opts: { aud?: string; iss?: string; exp?: string; key?: CryptoKey } = {},
  ) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(opts.iss ?? ISSUER)
      .setAudience(opts.aud ?? AUDIENCE)
      .setExpirationTime(opts.exp ?? "5m")
      .sign(opts.key ?? privateKey);

  const signedIn = await token({ email: "a@example.com" });

  /**
   * Calls the API as a@example.com. A FormData body is sent as is, `raw` is
   * sent unchanged as JSON, and any other body is serialised to JSON;
   * `headers` are added to the request.
   */
  const call = (
    path: string,
    init: { method?: string; body?: unknown; raw?: string; jwt?: string | null; headers?: Record<string, string> } = {},
  ) => {
    const headers: Record<string, string> = { ...init.headers };
    const jwt = init.jwt === undefined ? signedIn : init.jwt;
    if (jwt) headers["Cf-Access-Jwt-Assertion"] = jwt;
    let body: BodyInit | undefined;
    if (init.raw !== undefined) {
      headers["Content-Type"] = "application/json";
      body = init.raw;
    } else if (init.body instanceof FormData) body = init.body;
    else if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.body);
    }
    return dispatch(
      routes,
      new Request(new URL(path, "http://whiskerfile.test"), { method: init.method ?? "GET", headers, body }),
      server,
    );
  };

  /** Each request timeout a handler set, in seconds, in order. */
  const timeouts: number[] = [];
  const server: FakeServer = { timeout: (_req, seconds) => timeouts.push(seconds) };

  /** Answers a whole request as it is, for a client that makes its own. */
  const fetch = (req: Request) => dispatch(routes, req, server);

  return { db, ctx, dataDir, token, call, fetch, timeouts, pushed, otherKey: other.privateKey };
}
