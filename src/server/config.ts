const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  dataDir: env.DATA_DIR ?? "./data",
  backupDir: env.BACKUP_DIR ?? "./backups",
  backupCron: env.BACKUP_CRON ?? "0 3 * * *",
  // When the day's reminders go out. Like the backup schedule it is read in
  // the process's time zone (TZ), which also decides what "today" is.
  reminderCron: env.REMINDER_CRON ?? "0 8 * * *",
  // The contact push services are given: a mailto: or https: address. Empty
  // sends each device owner's own sign-in email.
  vapidSubject: env.VAPID_SUBJECT ?? "",
  // "access" verifies the Cloudflare Access JWT; "dev" signs everyone in as a
  // fixed local user and must never be used on a reachable host.
  authMode: env.AUTH_MODE === "dev" ? ("dev" as const) : ("access" as const),
  accessTeamDomain: env.CF_ACCESS_TEAM_DOMAIN ?? "",
  accessAud: env.CF_ACCESS_AUD ?? "",
  // Prints PDF reports; without it, reports answer 503.
  chromiumPath: env.CHROMIUM_PATH ?? "",
  // API keys for the AI features, each used while none is saved for its provider in Settings.
  envKeys: { anthropic: env.ANTHROPIC_API_KEY ?? "", openai: env.OPENAI_API_KEY ?? "" },
};
