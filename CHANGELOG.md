# Changelog

## Unreleased

### Added

- Medications: the medication form now asks **How it is given**: as needed, every day or on an interval, and shows only that way's fields. A medication with no doses per day and no interval is given **As needed**, those already entered included: it never has a dose due; with a usual dose its supply counts down by each dose logged, and it warns on the Health tab and the dashboard once no more doses are left than the number you enter, as a daily medication warns by days. A new medication given every day or as needed takes the **Quantity on hand** as it is added, kept as its first count. The Health tab shows about how much of a daily medication should be left today, and **Update supply** shows the expected figure beside a **Count of what is left**, so a count that differs puts it right.
- Doses given: the Calendar now shows the medication doses logged on each day, ticked and apart from what is due; a new **Day** view, on phones and wide screens, lays one day out by the clock: appointments, what is due and each dose given with its time and amount. The Calendar opens on today's Day view; **Month** shows the month, and pressing a day there opens that day. A pet's timeline lists them for the medications ticked **Show doses given on the timeline** on the medication form, with the amount, time and who gave them. That is off for a new medication, so a daily one does not fill the timeline, and on for the flea, worming and other interval treatments already entered. A medication with several doses a day says how many are in, such as "Methimazole due (1 of 2 given)", so a dose just logged is seen to have counted.
- Search the dashboard by name, species or breed. **With alerts** shows pets with vaccines or doses due, missed doses, low supplies or flagged lab results. **In memory** shows pets who have passed away. Select a weight, vaccine, medication or lab result to open the related records. All six record tabs now fit on a phone without scrolling sideways.
- **Chat** opens a full page alongside searchable saved conversations. **Ask about a pet** still opens a quick panel from other screens. Move between the two while an answer is being written. Chats stay temporary until you choose **Save chat**. You can resume, rename or delete a saved chat. Saved conversations belong to your account and are included in household database backups. The AI reads one pet's records and documents and cannot change them. Asking questions needs an API key and uses the provider and instructions in Settings.
- AI agents: Whiskerfile serves its own MCP server at `/mcp`, so an agent such as Claude Code can read every kind of record, file a report, add and correct records with the same checks as the forms, delete single records, and read stored PDFs and photos. It stays behind Cloudflare Access (with an Access service token) and also needs a token made in Settings, under **AI agents**, whose owner's name goes on what is added. The image now includes Poppler, which reads the PDFs. See the README for setting one up.
- Settings: **AI provider** chooses who reads lab documents, Anthropic or OpenAI, with the API key, model, effort and the assistant's instructions (which can be reset to the default). A key saved there is kept in its own file on the server, is never sent back to the browser and is not in backups, so it has to be entered again after a restore to a new machine; `ANTHROPIC_API_KEY` and the new `OPENAI_API_KEY` still work while none is saved. The default Anthropic model is now Claude Opus 5.6. Messages about a failed reading name the provider and say when it is the key, the model or the account's credit.
- License: Whiskerfile is released under the MIT License (`LICENSE`), which the published image now includes. The README lists the software the image carries under other licenses.
- Trends: the charts are now something to explore. Point anywhere on one (or tap it) for the nearest reading, its range and the change since the one before; on the Trends tab every chart shows that same day, and all of them cover the same dates. Buttons zoom them together to the last 3 or 6 months or 1, 2 or 5 years, with the scale fitted to what is in view. Each chart has a legend and shows its latest value and change; high results are ▲ and low ones ▼ as well as coloured, one-sided limits such as "≤ 14" are drawn, and the reference range can be switched off. Clicking a lab result opens its report. On Compare the legend shows each pet's latest value, fades the others when pointed at, and the tooltip lists every pet. PDF reports get the same marks and limits.
- Medications: say what a medication is **Measured in** (pills or tablets, liquid in ml, drops, applications, or something else) and its **Usual dose**, picked from quarters of a pill, quarter millilitres and so on, or typed. **Log a dose** starts on the usual dose and lets you change it each time; **Mark as given** logs it. This replaces "Amount per dose", which no longer needs the doses per day; medications already entered keep their figures and can be given a unit by editing them.
- Medications: **Log a dose**, on every screen, opens a side panel to note a dose just given: pick the pet, the medication, the dose and the time, which starts at now. It starts on the pet whose page is open, offers the usual dose and others to pick from, shows what the pet was given in the last 24 hours, and warns about interactions as **Mark as given** does. Each dose in the log now keeps how much was given.
- Labs: press a test on a lab report to open a chart of its results over time.
- Releases: tagging a version (`v1.2.3`) publishes the image to `ghcr.io/dpippenger/whiskerfile` for amd64 and arm64 hosts, and `compose.yaml` now runs that image instead of building one, so a host needs only `compose.yaml` and `.env`. The README's new **Updates** section covers updating by hand, automatically on a schedule (with the steps for a Synology NAS), and staying on or going back to one version.
- Reminders: notifications on a phone or in a browser (Web Push) about what the calendar has coming up: vaccines and medication doses due, courses ending and appointments. Each person turns them on per device in **Settings**, can send a test notification, and chooses which kinds of event to be reminded of and how many days ahead; those choices apply to all their devices. The server sends at most one notification per person a day (`REMINDER_CRON`, 08:00 in the `TZ` time zone by default): an event is announced once ahead and once on its day, never twice, and never for a pet that has passed away. Tapping a notification opens the record (an appointment's form, or the pet's Health tab), or the calendar when it covers several. An iPhone or iPad needs Whiskerfile added to the Home Screen first. Messages are encrypted for the device and sent over outbound connections only; devices are listed in Settings and can be removed there, including those of someone who has left the household.
- Medications: a medication can repeat on an interval you enter (every N days, weeks or months, as the vet or the label says), for flea, tick and worming treatments. Each dose given is logged with its date and who gave it, and can be corrected or removed. The next dose follows from the last one given (a month after 31 January is the end of February) and shows as overdue or due soon the way vaccines do, on the pet's Health tab, its dashboard card and the Calendar. **Mark as given** records today's dose in one tap from the Health tab or the dashboard. Nothing is due for a pet that has passed away, and medications without an interval are unchanged.
- Medications: short courses such as an antibiotic. Enter a course by its stop date or by its length in days (both are saved as the start and stop dates); while it runs, the pet's Health tab and dashboard card show which day it is on, such as "Day 4 of 10". Enter the doses per day from the vet or the label and each day's doses can be ticked off with **Mark as given**, with missed doses counted; the Calendar shows the next day that wants a dose and the course's last day. A finished course is listed under History with the doses given out of those expected. Nothing shows for a pet that has passed away, and medications with a stop date and no doses per day only gain the day count.
- Medications: prescription supply. Enter the amount used each dose (0.5 for half a tablet) beside the doses per day, the refills remaining and how many days of warning you want, then record what is on hand with **Update supply** on the pet's Health tab, as a refill or a count. The app estimates the day the supply runs out and shows it with the medication and on the Calendar, and reminders cover it as **Medication supplies running out** in Settings; within your warning days the Health tab and the pet's dashboard card say it is running low, and that the prescription needs renewing when no refills remain. A refill takes one off the refills remaining, and every refill and count is kept under **Refills and counts**, where each can be corrected or removed. The estimate follows the schedule from the day of the count; nothing is built in, and nothing warns for a pet that has passed away or a medication that has ended.
- Medications: dose times and interactions, for a household where several people give the medicine. Each dose is logged with the time it was given as well as the day and who gave it; **Mark as given** records the time of the tap, any medication being given can be marked, and the time is corrected with the date under **Doses given**. The pet's Health tab lists each medication's doses given today with their time and who gave them. On the medication form you can set a rule against each of the pet's other medications, from the vet or the label: **Do not give together**, or **Keep hours apart** with the number of hours. A rule belongs to both medications at once, shows on each, and goes when either is deleted. Marking or correcting a dose that breaks a rule (the other medication was given within those hours, or the same day for one never given together) logs nothing and shows which medication, when it was given and by whom; **Give anyway** logs it. The check is made by the server, so it counts a dose someone else logged a moment ago. No rule or number of hours is built in.
- Calendar: a new **Calendar** screen lists what is coming up for every living pet, a month at a time: each vaccine's next due date, the last day of each medication course, and appointments. It is a month grid on wide screens and an agenda on phones, with a pet filter, and overdue vaccines and appointments whose visit was never recorded are called out above it. What counts as late follows your device's date. Appointments (date, optional time, vet, reason, notes) are added, edited and deleted there, and once the day has come **Record the visit** turns one into a vet visit with the form already filled in. A pet's page lists its own appointments above the timeline, and **Add record** offers **Appointment**.
- Vets: save each vet once with their clinic, phone, email, address, website and notes, on the new **Vets** screen. Visits, lab reports and vaccinations link to a saved vet, picked in their forms (with **New vet** to add one on the spot), and each pet can have a usual vet. A vet's page shows their contact details, with phone and email as links, and every linked record across pets. The clinic and vet typed on earlier visits and vaccinations are turned into vets and linked automatically; deleting a vet keeps its records and only clears the link.
- Lab document import: the vet and clinic printed on a report are read too. When they match exactly one saved vet (case and punctuation aside), that vet is selected and the notice says so; with no match, or several, nothing is selected and the notice names the vet as printed so you can pick it or add it with **New vet**. A vet you already chose is kept, and a document never adds a vet or contact details.
- Lab form: **Read results from a document** sends the lab's PDF or a photo of the report to your AI provider, attaches it to the report, and fills in each result, unit and range as printed for you to check before saving. Typed values are never replaced, unmatched results are listed, and ranges come only from the document. Needs an API key (see **AI provider** above).

### Fixed

- Calendar: opens when the browser reports a language such as `en-US@posix`, instead of showing an error. The first day of the week now follows the browser's resolved locale.
- Dashboard: left open past midnight, it moves on to the new day instead of still showing yesterday's doses as given today.
- Forms: a date, time or number left half typed, or a date that doesn't exist, is pointed out instead of being saved as empty. A failed refresh no longer replaces the page and loses the form being filled in. A form closes once the page shows what it saved, so opening the record again can't bring the old values back, and a save that finishes after its form was cancelled leaves the next form open.
- Medications: **Mark as given** without a connection says so at once, instead of logging the dose later with the time the connection came back.
- Security: a change sent by a page on another site is refused, even from a browser that is signed in.
- Pets: an address that isn't a pet number shows "Pet not found" instead of a blank page; a pet under a week old shows its age in days; the pet list sorts names without regard to case; a chip registry saved without a chip number shows on the Details card; deleting a registry that pets still use shows the "in use" message even after earlier form errors.
- Files: uploading a file again under a new name, or by another household member, keeps that name and uploader. The API no longer deletes a visit's files or a lab report's documents through the standalone-file route, and refuses a preview for an image small enough to be its own.
- Records: standalone readings are weights only, and a reading's kind is fixed once recorded. Switching a visit to a home exam warns that the clinic and vet will be removed, and the dialog title follows the kind chosen.
- Labs: a value with a space inside the number, such as `1 035`, is kept as printed instead of being read as 1035 (stored values are re-read at startup). A lab report can no longer link a home exam as its visit or attach another pet's file. Deleting a test from the catalog asks for a confirming second click.
- Health: a pet that has passed away no longer shows "Next due" dates, and its medication courses read as ended on the timeline; vaccines and medications now follow one rule for a date of passing.
- Trends: the shaded reference range covers every result, including the latest, and a single result shows its range (also in PDF reports). Compare says how many of a pet's results were not drawn and why.
- Reports: one failed font read no longer breaks every later PDF until restart; a failure before printing returns the usual error and is logged; closing the dialog while the PDF is being prepared cancels the download; the dialog shows the server's message when no field on screen is at fault.
- Lab document import: a result whose printed range is too long for the form is listed as not filled in; a document that can't be read no longer stays attached, and the picker offers only PDFs and images; a PDF without a `.pdf` name is read as a PDF; the notice counts only the results it filled in; PNG and GIF documents small enough for the API are sent unmodified.
- API: dates in the future (later than tomorrow in UTC, to allow for the browser's time zone) are refused for visits, weights, files, lab reports, a pet's birth and passing dates, vaccinations and conditions, as the forms already did.
- Backups: a backup that fails after its database snapshot is written records the snapshot with the failed run, so it stays listed and downloadable.
- The server finds its migrations wherever it is started from.
- Backups: a file that was damaged when it was backed up is copied again once it has been repaired, and a damaged file never replaces a good copy.
- Files: after a backup is restored, a browser no longer shows an older file it had kept in place of a new one.
- Lab document import: a reading that takes too long ends with the app's own message, before Cloudflare cuts it off with an error.
- README: Cloudflare's signed header is checked on every `/api` request, not every request.

### Development

- A new logo, a cat-shaped file with one ear folded like a page corner, is the app icon (browser tab, Home Screen and notifications) and sits beside the name in the app. The README opens with a banner and shows screenshots of the dashboard, a lab report, trend charts, the calendar and the phone layout, taken from the sample data.
- Pull requests are gated by CI: formatting, lint (`bun lint`), type check, tests, unused code (knip), migration drift, commit messages, a dependency audit, and a smoke test of the built image, which prints a real report. `make check` and `make ci` run the same checks locally, and git hooks format and lint staged files, check commit messages (commitlint) and run `make check` before a push. Dependabot proposes dependency updates weekly.
- Bun 1.5 and TypeScript 7.1. `bun lint` is part of the Bun release now, so the pinned canary build and its install script are gone.
- Tests: the lab form's document reading (attach, fill, notice, failures) runs in a DOM (happy-dom) against the in-process API; `scripts/read-lab.ts`, the image scaling, the API client and upload previews, the rest of the PDF report page and several refusal paths are now covered too.
- Tests: the screens tested in a DOM wait, after each test, for the requests, TanStack Query notifications and React tasks the test left running (`settled` in `src/web/test-support.ts`). A run no longer ends now and then with an unhandled `window is not defined` error after every test passed.

## Phase 6: PDF health reports (2026-11-18)

### Added

- Health report: **Report** on a pet's page downloads a PDF (details, weight chart, lab trend charts, every lab report with ranges and flags, vaccinations, medications and conditions), for all records or a chosen period. It is built on the server and printed by Chromium, which the image now includes; set `CHROMIUM_PATH` to use it outside Docker.
- The image runs under `tini`, so the processes Chromium leaves behind are reaped.

## Phase 5: vaccinations, medications and conditions (2026-11-18)

### Added

- Health tab: vaccinations (each vaccine's latest dose, flagged overdue or due within 30 days, with earlier doses beneath), current medications, conditions (diagnoses, allergies, surgery, dental) and a history of past medications and resolved conditions. Due dates come from the certificate or reminder; the app never works out a schedule. Nothing is flagged for a pet that has passed away.
- Add record offers vaccinations, medications and conditions.
- Dashboard: each living pet's card lists vaccines overdue or due within 30 days, and the results outside their printed range on its latest lab report.
- Timeline: lab reports, vaccine doses, the start of each medication and each condition appear alongside visits, weights and files, and can be opened or edited from there.

### Fixed

- Lab results printed as negative numbers (such as a base excess of -1, including with a typographic minus sign) are read as numbers, so they are flagged and charted. Results saved earlier are re-read when the app starts.

## Phase 4: trends and comparisons (2026-11-18)

### Added

- Compare: one metric (weight or a test) for several pets on one chart, by date or by age, each pet in its own colour. Only results in one unit are plotted, and pets left out (another unit, no results, or no birth date when comparing by age) are named.
- Trends tab: a chart per chosen metric (weight, and each test with numeric results) on a real time axis, over the reference range printed on each report, with flagged points coloured and limit results (such as <0.5) drawn hollow. Results in another unit, or without a number, are counted and named rather than drawn.
- The weight tab's trend line is now a chart with dates on its axis and a zoom slider for long histories.

## Phase 3: lab results (2026-11-18)

### Added

- Lab reports: results kept exactly as printed (including "<0.5" and qualitative results), with the reference range from each report, High/Low flags, a range bar, and the previous result with its change. Reports link to a visit and carry their original documents.
- Lab entry: a keyboard-friendly grid (Enter moves down a column) that copies the tests from the last report, adds a whole category or single tests, pre-fills each unit and range from the pet's last result for that test, previews High/Low as you type, and attaches the original report.
- The test catalog can be edited in Settings; a test with results can't be removed.
- A catalog of 62 common tests (chemistry, electrolytes, CBC, endocrine, urinalysis and others), with codes and units but no built-in reference ranges.
- Web app manifest and icons: install Whiskerfile to an Android home screen or as a desktop app.

### Fixed

- Dashboard cards keep a usable width beside the sidebar on tablets.

## Phase 2: pets and records (2026-11-18)

### Added

- Pet profiles: photo (shrunk in the browser, location data removed), species, breed, sex, spay/neuter status, birth date with computed age, date of passing, coat and eye colour, notes, and a fixed chart colour.
- Microchip number and registry, with a link to AAHA's universal chip lookup. Registries are editable in Settings.
- Vet visits and home exams with vitals (weight, temperature, heart and breathing rate, body condition), plus standalone weigh-ins; every record names its author.
- Per-person display units (lb/kg, °F/°C); readings are stored in grams and °C.
- Timeline, weight tab with trend line and history, and dashboard cards with latest weight and last vet visit.
- File attachments on visits or filed on their own, stored as original bytes, with small previews for large images and a Files tab.

## Phase 1: foundation (2026-11-18)

### Added

- Bun server with SQLite storage and migrations at startup.
- Sign-in through Cloudflare Access; every API request is verified.
- Scheduled backups with 7 daily, 4 weekly and 12 monthly snapshots, plus on-demand backup and download in Settings.
- Docker image and compose stack with a Cloudflare tunnel and no published port.
