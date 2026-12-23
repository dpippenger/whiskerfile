import { createRemoteJWKSet } from "jose";
import index from "../web/index.html";
import { apiRoutes } from "./app";
import { createAuthenticator, createMcpAuthenticator, type AuthOptions } from "./auth";
import { failInterruptedRuns, runBackup } from "./backup";
import { config } from "./config";
import Anthropic from "@anthropic-ai/sdk";
import { openDb } from "./db";
import { mcpRoutes } from "./mcp";
import { vapidKeys, webPush } from "./push";
import { sendReminders } from "./reminders";
import { claudeLabReader } from "./import/claude";
import { chromiumPdf } from "./report/pdf";
import { localToday } from "../shared/dates";
import { staticRoutes } from "./static";

function authOptions(): AuthOptions {
  if (config.authMode === "dev") {
    console.warn("AUTH_MODE=dev: every request is signed in as a local user. Do not expose this server.");
    return { mode: "dev" };
  }
  if (!config.accessTeamDomain || !config.accessAud) {
    throw new Error("Set CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD, or AUTH_MODE=dev for local development.");
  }
  const issuer = `https://${config.accessTeamDomain}`;
  return {
    mode: "access",
    issuer,
    audience: config.accessAud,
    keys: createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)),
  };
}

const { sqlite, db } = openDb(config.dataDir);
const ctx = {
  sqlite,
  db,
  dataDir: config.dataDir,
  backupDir: config.backupDir,
  renderPdf: config.chromiumPath ? chromiumPdf(config.chromiumPath) : undefined,
  readLab: config.anthropicApiKey ? claudeLabReader(new Anthropic({ apiKey: config.anthropicApiKey })) : undefined,
  push: webPush(await vapidKeys(db), config.vapidSubject),
};

failInterruptedRuns(db);
Bun.cron(config.backupCron, async () => {
  const run = await runBackup(ctx);
  if (run.status === "failed") console.error(`Backup failed: ${run.error}`);
});
// Not run at startup: a restart in the night must not send the day's reminders early.
Bun.cron(config.reminderCron, async () => {
  try {
    await sendReminders(ctx, localToday());
  } catch (err) {
    console.error(`Reminders failed: ${err instanceof Error ? err.message : String(err)}`);
  }
});

const auth = authOptions();
const server = Bun.serve({
  port: config.port,
  // Uploads are capped at 25 MB, which is 33.4 MB in an MCP message's base64; this
  // rejects anything far larger before it is read.
  maxRequestBodySize: 36 * 1024 * 1024,
  development: process.env.NODE_ENV !== "production" && { hmr: true, console: true },
  routes: {
    "/healthz": new Response("ok"),
    ...staticRoutes,
    ...apiRoutes(ctx, createAuthenticator(db, auth)),
    ...mcpRoutes(ctx, createMcpAuthenticator(db, auth)),
    "/*": index,
  },
});

console.log(`Whiskerfile listening on ${server.url}`);
