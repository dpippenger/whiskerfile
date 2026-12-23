<p align="center">
  <img src="docs/images/banner.png" alt="Whiskerfile: self-hosted medical records for your pets" width="100%">
</p>

Self-hosted medical records for your pets: cats first, dogs and other animals welcome. It runs at home in Docker and is reached through a Cloudflare tunnel, with Cloudflare Access handling sign-in.

Status: in place are the foundation (server, sign-in, scheduled backups), pet profiles (photo, identity, microchip and registry), records (vet visits, home exams, vitals, weigh-ins and attached files, with a timeline, weight history and file gallery), lab reports (entered by hand from the printed report, with ranges, flags and history), trend charts per pet, comparisons across pets, vaccinations, medications (with repeating treatments, short courses with their progress and daily doses, a log of doses given with the amount, the time and who gave each, noted from any screen, warnings from the interaction rules you enter between medications, and a prescription's supply with an estimate of when it runs out) and conditions, vets with their contact details, linked from the visits, lab reports and vaccinations they were involved in, a calendar of vaccines and repeating doses due, courses ending, supplies running out and booked appointments across all pets, and reminders of those events as notifications on a phone or in a browser. The dashboard shows each pet's vaccines and medication doses due, medications running low and out-of-range lab results, each pet's health report downloads as a PDF to share with a vet, and lab results can be read from a PDF or photo of the report with Anthropic's or OpenAI's models. **Ask about a pet** answers questions from a pet's records and documents with the same models. An AI agent such as Claude Code can read, add and correct records through the built-in MCP server.

See [CHANGELOG.md](CHANGELOG.md) for what each phase added. Each feature's requirements, as built, are in [docs/specs/](docs/specs/): [platform](docs/specs/platform-foundation/spec.md), [pet profiles](docs/specs/pet-profiles/spec.md), [visits and files](docs/specs/visits-and-files/spec.md), [lab results](docs/specs/lab-results/spec.md), [trends and compare](docs/specs/trends-and-compare/spec.md), [health records](docs/specs/health-records/spec.md), [PDF reports](docs/specs/pdf-health-reports/spec.md), [lab document import](docs/specs/lab-document-import/spec.md), [vets](docs/specs/vets/spec.md), [calendar](docs/specs/calendar/spec.md), [reminders](docs/specs/reminders/spec.md), [AI providers](docs/specs/ai-providers/spec.md), [chat](docs/specs/pet-chat/spec.md) and [MCP server](docs/specs/mcp-server/spec.md).

## What it looks like

Every screen works on a desktop and on a phone. The pets below are sample data (`bun run seed:dev`), with drawn portraits in place of photos.

**Dashboard** — Search by name, species or breed, or select **With alerts** to see which pets need attention. Select a weight, vaccine, medication or flagged lab result to open its records.

![The dashboard: one card per pet with alerts and a weight sparkline](docs/images/dashboard.png)

|                                                Lab reports                                                 |                                            Trends                                            |
| :--------------------------------------------------------------------------------------------------------: | :------------------------------------------------------------------------------------------: |
| ![A lab report with each result, its reference range, flag and previous value](docs/images/lab-report.png) | ![Trend charts of weight and a lab test against its reference range](docs/images/trends.png) |
|                    Results as printed, flagged against the range, beside the last value                    |                   Weight and any lab test over time, with the range shaded                   |

**Calendar**: vaccines and doses due, courses ending, supplies running out and appointments across all pets.

![The calendar: overdue items called out above a month grid](docs/images/calendar.png)

**On a phone**: the same screens, with reminders as notifications.

<p align="center">
  <img src="docs/images/phone.png" alt="Three phone screens: the dashboard, one pet with its vaccinations and the calendar agenda" width="820">
</p>

## Run it at home

You need Docker, a domain on Cloudflare, and a Cloudflare Zero Trust team (the free plan is enough).

1. In Zero Trust, create a tunnel and copy its token. Add a public hostname to it (for example `pets.example.com`) with the service `http://app:3000`.
2. Create a self-hosted Access application for that hostname. Add Google as a login method and a policy that allows only your household's email addresses. Copy the application's Audience (AUD) tag.
3. Put `compose.yaml` and `.env.example` in a folder on the host (the rest of the repository is not needed). Copy `.env.example` to `.env` and fill in `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` and `TUNNEL_TOKEN`.
4. Create the data and backup folders yourself, so they belong to you and not to root, then start it:

   ```sh
   mkdir -p data backups
   docker compose up -d
   ```

   Compose pulls the published image, `ghcr.io/dpippenger/whiskerfile:latest`, which exists for amd64 and arm64 hosts.

   The app runs as user 1000. If `id -u` prints something else, set `APP_UID` and `APP_GID` in `.env`. A custom `BACKUP_PATH` must exist and be writable by that user.

The app container publishes no port on the host, so the tunnel is the only way in. The app also verifies Cloudflare's signed header on every `/api` and `/mcp` request and rejects anything without it; the health check, icons and the app page itself hold no data and are served without one.

## Updates

Each release is published as `ghcr.io/dpippenger/whiskerfile:<version>` and as `latest`. To update, run this in the folder that holds `compose.yaml`; containers are recreated only when their image changed:

```sh
docker compose pull && docker compose up -d
```

To update automatically, schedule that command daily, shortly after the nightly backup (03:30 with the default `BACKUP_CRON`), so a snapshot always exists from before a release changes the database. On a Synology NAS: Control Panel, Task Scheduler, Create, Scheduled Task, User-defined script, run as `root`, with `cd /volume1/docker/whiskerfile &&` in front of the command.

To stay on one version or go back to one, replace `latest` in `compose.yaml` with the version, such as `1.2.3`. Going back past a release that changed the database also needs the snapshot from before it (see Backups).

## Health reports

**Report** on a pet's page downloads a PDF of the pet's details, weight chart, a trend chart for each test with two or more results, every lab report with its ranges and flags, vaccinations, medications and conditions, for all records or a chosen period. The image includes Chromium, which prints it.

## Backups

The database and uploaded files are copied to the backup folder every night at 03:00 (`BACKUP_CRON`, read in the `TZ` time zone). Set `BACKUP_PATH` to a folder on a different disk or a NAS share. Seven daily, four weekly and twelve monthly snapshots are kept. Settings shows each run and lets you back up on demand or download a snapshot.

To restore: stop the stack, copy a snapshot from `<backup folder>/db/` over `data/whiskerfile.sqlite`, delete `data/whiskerfile.sqlite-wal` and `data/whiskerfile.sqlite-shm` if present, copy `<backup folder>/uploads/` into `data/uploads/`, and start the stack again. API keys saved in Settings are not part of a backup; enter them again if `data/ai-keys.json` is gone.

## Reminders

Each person turns reminders on per device in Settings, under **Reminders**, and can send a test notification from there. Once a day (`REMINDER_CRON`, 08:00 by default) the server sends each person at most one notification about what the calendar has coming up: first a chosen number of days ahead (a week unless changed), then on the day. Which kinds of event, and how far ahead, are each person's own choice and apply to all their devices.

- Set `TZ` to your household's time zone: it decides which day is "today" for reminders and when the schedule fires.
- On an iPhone or iPad, open Whiskerfile in Safari, choose Share, then Add to Home Screen, and turn reminders on in the app opened from the Home Screen (iOS 16.4 or later). Android and desktop browsers need nothing extra.
- Notifications travel through the browser maker's push service (Google, Mozilla, Apple or Microsoft), encrypted so that only the device can read them. The server only makes outbound requests, so nothing new is reachable from outside. Each push service is given a contact address with every message: `VAPID_SUBJECT` if you set it (a `mailto:` or `https:` address), otherwise the sign-in email of the device's owner.
- The signing keys are created at first start and kept in the database, so they are part of every backup. A device that is lost or replaced can be removed from the list in Settings; one whose subscription has expired is removed automatically.
- Reminders reach a device without a sign-in, so removing someone from the Access policy does not stop theirs. Settings lists other people's devices too: when someone leaves the household, remove their devices there.

## AI provider

Reading lab reports and asking about a pet use an AI provider of your choice, Anthropic or OpenAI, with your own API key. Choose it in Settings, under **AI provider**, and paste a key from your account there. What is read is sent to that provider's API and billed to your account. The settings are the household's: anyone who can sign in can change them.

- **Key**: kept on the server in `data/ai-keys.json`, readable only by the user the app runs as. It is never shown again, only its last 4 characters, and it is not in the backups or the database snapshots Settings offers for download. After restoring a backup to a new machine, enter it again. Alternatively set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in `.env`; a key saved in Settings is used first.
- **Model** and **effort**: Claude Opus 5.6 or GPT-6.3 Astra at high effort until you change them. Type any model ID; the suggestions are the models your key can use. Each provider keeps its own choice.
- **Assistant's instructions**: what the assistant is told before it answers questions about a pet, with a default you can edit and go back to. Reading lab reports doesn't use them.

## Reading lab reports

With a key in place, **Read results from a document** on the lab form fills it in. Pick the lab's PDF or a photo of a printed receipt: the document is attached to the report and sent to your AI provider, which reads each result, unit and range as printed and matches them to your list of tests. The form is filled in for you to check; nothing is saved until you save it. Values you have already typed are kept, results that aren't in your list are listed for you to add by hand, and no range is ever filled in that the document doesn't print. When the vet printed on the report is one of your saved vets, that vet is selected; a vet is never added from a document. Without a key, the form says where to add one.

## Asking about a pet

Open **Chat** to choose a pet and ask a question about its records and documents. From another screen, **Ask about a pet** opens a quick panel that starts on the pet whose page is open. **Open full chat** brings the question, draft and any answer in progress into the workspace.

**Save chat** gives a conversation a title and keeps it across devices. Later replies save automatically when the answer ends. Open **Saved chats** on a phone or use the list on the right on desktop to search by pet or title. Open a chat to continue it, rename it or delete it. Reading a saved conversation makes no AI request.

| [Full chat on desktop](docs/images/chat.png) | [On a phone](docs/images/chat-phone.png) |
| --- | --- |
| ![A saved conversation about weight beside the history list](docs/images/chat.png) | <img src="docs/images/chat-phone.png" alt="The same conversation on a phone" width="220"> |

The screenshots use sample records and simulated replies.

- New chats are temporary. Reloading the page clears unsaved messages and drafts.
- Only your account can open your saved chats in the app. **Anyone with a database backup can read the saved chats in that backup.** Deleting a pet removes all its saved chats for every user. Deleting a chat or a pet leaves existing backups intact.
- The AI sees one pet at a time and can't change any records. To log a dose or correct a record, use the app's own forms.
- The questions, and the records and documents read to answer them, are sent to your AI provider and billed to your account. A question can take several requests, each repeating what was read so far.
- An answer can be wrong. Check it against the records, and ask your vet before acting on it.
- Text in a document can be written to mislead an AI. An answer therefore never shows links or images, and the AI is told to treat documents as information, not instructions.

## AI agents (MCP server)

Whiskerfile serves an [MCP](https://modelcontextprotocol.io) server at `/mcp`, so an AI agent can look things up, file a report you give it and correct records, with the same checks as the forms. What it adds is recorded under your name. What it reads is sent to the company that runs the agent's model: the agent brings its own, and the AI provider chosen above plays no part.

The server stays behind Cloudflare Access, so an agent needs two things:

1. **A Cloudflare service token**, which gets it past the sign-in page. In Zero Trust, under Access controls, Service credentials, Service Tokens, create one and copy its Client ID and Client Secret. Then add a second policy to Whiskerfile's Access application with the action **Service Auth** that includes that token. A service token opens only the MCP server, never the app itself.
2. **A Whiskerfile token**, which says whose agent it is. In Settings, under **AI agents**, create one and copy it: it is shown once. Only its hash is stored.

Settings then shows the command for Claude Code; fill in the Client ID and Secret:

```sh
claude mcp add --transport http --scope user whiskerfile https://pets.example.com/mcp \
  --header "Authorization: Bearer wf_…" \
  --header "CF-Access-Client-Id: <client id>" \
  --header "CF-Access-Client-Secret: <client secret>"
```

Any other client that speaks Streamable HTTP and can send headers works with the same address and headers. An agent that can run curl uploads a file with `curl -F file=@report.pdf https://pets.example.com/mcp/files` and those headers.

- The agent can read every record, add and change them, read stored PDFs (a scan as page images) and photos, and delete single records. It can't delete a pet.
- Every token in the household is listed in Settings, with when it was last used, and anyone can revoke one. A token works until then: when someone leaves the household, revoke theirs there and delete their service token in Cloudflare. Tokens are part of a backup, so restoring one also brings back tokens revoked since: check the list afterwards.
- Text in a document can be written to mislead an agent. Whiskerfile marks it as the document's own words, but look over what an agent saves from a document you don't trust.

## Development

```sh
bun install
bun run dev      # http://localhost:3000, signed in as a local user
bun run seed:dev # in a second terminal: adds sample pets, weights, visits, files, lab reports and appointments to the dev server
bun test
bun check
```

`bun run dev` sets `AUTH_MODE=dev`, which skips sign-in. Never set that on a server other people can reach.

PDF reports need Chromium: set `CHROMIUM_PATH` (in `.env` or the shell) to a Chromium or headless-shell binary, for example `npx playwright install chromium-headless-shell` and its `headless_shell`. Without it, reports answer 503. With it set, `bun test` also prints one real report.

Reading PDFs through the MCP server needs Poppler (`apt install poppler-utils` or `brew install poppler`). Without it, the tests that run the real programs are skipped.

`bun run read:lab <file>` reads one lab PDF or photo and prints what the form would be filled with, which is the way to check the reading on real reports. It needs `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` (Anthropic reads when both are set), uses that provider's default model, and is billed; `bun test` never calls an API.

Database schema lives in `src/server/db/schema.ts`. After changing it, run `bun run db:generate` and commit the new migration; migrations apply on startup.

Every pull request runs the CI workflow (`.github/workflows/ci.yml`), and `main` requires its `ci-gate` check. The same checks run locally through `make`:

```sh
make check # before pushing: format check, lint, type check, tests, unused code (knip), migration drift
make ci    # everything CI gates on: check, plus commit messages, the dependency audit and the image smoke test (needs docker)
make help  # each check as its own target
```

`make image` boots the production image and checks that the front end is bundled, a report prints, and an agent can read that report back through the MCP server. CI installs the Bun named in `.bun-version`, which must match the `Dockerfile`.

To release, push a version tag from `main` (`git tag v1.2.3 && git push origin v1.2.3`). The release workflow (`.github/workflows/release.yml`) builds the image for amd64 and arm64, each on a runner of its own kind, smoke tests both, and publishes them as `ghcr.io/dpippenger/whiskerfile:1.2.3` and `latest`. Every `v*` tag moves `latest`.

Lint is `bun lint` with the rules in `.oxlintrc.json`.

`bun install` sets up the git hooks (husky): pre-commit formats and lints the staged files, commit-msg checks the message is a [Conventional Commit](https://www.conventionalcommits.org/) (commitlint), and pre-push runs `make check`. CI checks the pull request's title and commits the same way. Dependabot (`.github/dependabot.yml`) proposes updates weekly for the packages, the actions and the Docker images.

## License

Whiskerfile is released under the [MIT License](LICENSE).

The published image also carries software that is not Whiskerfile's and keeps its own license: the [Bun](https://bun.com/docs/project/license) runtime (MIT, with JavaScriptCore under the LGPL linked into it), Chromium, [Poppler](https://poppler.freedesktop.org) (GPL, run as a separate program to read PDFs), the Debian base system, and the packages under `node_modules`.
