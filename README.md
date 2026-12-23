<p align="center">
  <img src="docs/images/banner.png" alt="Whiskerfile: self-hosted medical records for your pets" width="100%">
</p>

Self-hosted medical records for your pets: cats first, dogs and other animals welcome. It runs at home in Docker and is reached through a Cloudflare tunnel, with Cloudflare Access handling sign-in.

Status: in place are the foundation (server, sign-in, scheduled backups), pet profiles (photo, identity, microchip and registry), records (vet visits, home exams, vitals, weigh-ins and attached files, with a timeline, weight history and file gallery), lab reports (entered by hand from the printed report, with ranges, flags and history), trend charts per pet, comparisons across pets, vaccinations, medications (with repeating treatments, short courses with their progress and daily doses, a log of doses given with the amount, the time and who gave each, noted from any screen, warnings from the interaction rules you enter between medications, and a prescription's supply with an estimate of when it runs out) and conditions, vets with their contact details, linked from the visits, lab reports and vaccinations they were involved in, a calendar of vaccines and repeating doses due, courses ending, supplies running out and booked appointments across all pets, and reminders of those events as notifications on a phone or in a browser. The dashboard shows each pet's vaccines and medication doses due, medications running low and out-of-range lab results, each pet's health report downloads as a PDF to share with a vet, and lab results can be read from a PDF or photo of the report with Anthropic's or OpenAI's models.

See [CHANGELOG.md](CHANGELOG.md) for what each phase added. Each feature's requirements, as built, are in [docs/specs/](docs/specs/): [platform](docs/specs/platform-foundation/spec.md), [pet profiles](docs/specs/pet-profiles/spec.md), [visits and files](docs/specs/visits-and-files/spec.md), [lab results](docs/specs/lab-results/spec.md), [trends and compare](docs/specs/trends-and-compare/spec.md), [health records](docs/specs/health-records/spec.md), [PDF reports](docs/specs/pdf-health-reports/spec.md), [lab document import](docs/specs/lab-document-import/spec.md), [vets](docs/specs/vets/spec.md), [calendar](docs/specs/calendar/spec.md) and [reminders](docs/specs/reminders/spec.md).

## What it looks like

Every screen works on a desktop and on a phone. The pets below are sample data (`bun run seed:dev`), with drawn portraits in place of photos.

**Dashboard**: every pet at a glance, with vaccines and doses due, out-of-range lab results and the latest weight.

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

The app container publishes no port on the host, so the tunnel is the only way in. The app also verifies Cloudflare's signed header on every `/api` request and rejects anything without it; the health check, icons and the app page itself hold no data and are served without one.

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

Reading lab reports uses an AI provider of your choice, Anthropic or OpenAI, with your own API key. Choose it in Settings, under **AI provider**, and paste a key from your account there. What is read is sent to that provider's API and billed to your account. The settings are the household's: anyone who can sign in can change them.

- **Key**: kept on the server in `data/ai-keys.json`, readable only by the user the app runs as. It is never shown again, only its last 4 characters, and it is not in the backups or the database snapshots Settings offers for download. After restoring a backup to a new machine, enter it again. Alternatively set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in `.env`; a key saved in Settings is used first.
- **Model** and **effort**: Claude Opus 5.6 or GPT-6.3 Astra at high effort until you change them. Type any model ID; the suggestions are the models your key can use. Each provider keeps its own choice.
- **Assistant's instructions**: what the assistant is told before it answers questions about a pet, with a default you can edit and go back to. Reading lab reports doesn't use them.

## Reading lab reports

With a key in place, **Read results from a document** on the lab form fills it in. Pick the lab's PDF or a photo of a printed receipt: the document is attached to the report and sent to your AI provider, which reads each result, unit and range as printed and matches them to your list of tests. The form is filled in for you to check; nothing is saved until you save it. Values you have already typed are kept, results that aren't in your list are listed for you to add by hand, and no range is ever filled in that the document doesn't print. When the vet printed on the report is one of your saved vets, that vet is selected; a vet is never added from a document. Without a key, the form says where to add one.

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

`bun run read:lab <file>` reads one lab PDF or photo and prints what the form would be filled with, which is the way to check the reading on real reports. It needs `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` (Anthropic reads when both are set), uses that provider's default model, and is billed; `bun test` never calls an API.

Database schema lives in `src/server/db/schema.ts`. After changing it, run `bun run db:generate` and commit the new migration; migrations apply on startup.

Every pull request runs the CI workflow (`.github/workflows/ci.yml`), and `main` requires its `ci-gate` check. The same checks run locally through `make`:

```sh
make check # before pushing: format check, lint, type check, tests, unused code (knip), migration drift
make ci    # everything CI gates on: check, plus commit messages, the dependency audit and the image smoke test (needs docker)
make help  # each check as its own target
```

`make image` boots the production image and checks that the front end is bundled and a report prints. CI installs the Bun named in `.bun-version`, which must match the `Dockerfile`.

To release, push a version tag from `main` (`git tag v1.2.3 && git push origin v1.2.3`). The release workflow (`.github/workflows/release.yml`) builds the image for amd64 and arm64, each on a runner of its own kind, smoke tests both, and publishes them as `ghcr.io/dpippenger/whiskerfile:1.2.3` and `latest`. Every `v*` tag moves `latest`.

Lint is `bun lint` with the rules in `.oxlintrc.json`.

`bun install` sets up the git hooks (husky): pre-commit formats and lints the staged files, commit-msg checks the message is a [Conventional Commit](https://www.conventionalcommits.org/) (commitlint), and pre-push runs `make check`. CI checks the pull request's title and commits the same way. Dependabot (`.github/dependabot.yml`) proposes updates weekly for the packages, the actions and the Docker images.

## License

Whiskerfile is released under the [MIT License](LICENSE).

The published image also carries software that is not Whiskerfile's and keeps its own license: the [Bun](https://bun.com/docs/project/license) runtime (MIT, with JavaScriptCore under the LGPL linked into it), Chromium, the Debian base system, and the packages under `node_modules`.
