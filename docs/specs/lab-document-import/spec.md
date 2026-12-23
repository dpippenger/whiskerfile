# Requirements Document: Lab Document Import

## Introduction

Whiskerfile stores lab reports as results typed into the lab form (see `docs/specs/lab-results/spec.md` for manual entry, ranges, flags and the "earlier result" pre-fill). Reports arrive as IDEXX-style PDFs or as receipt-style printouts from in-clinic analysers, and typing dozens of values is slow and error-prone. Lab Document Import lets the user pick the PDF or a photo of the printout; the server sends it to the household's AI provider, Anthropic or OpenAI, whose model transcribes each result, unit and range as printed, and the form is filled in for the user to check and save.

The feature is optional. It works only while the chosen provider has an API key, and every document read is sent to that provider's API and billed to that account. Choosing the provider, its key, model and effort is specified in `docs/specs/ai-providers/spec.md`. The project's hard rule applies throughout: the app never invents medical facts. A range is filled only when the document prints it, imported rows bypass the earlier-result pre-fill, values the user has typed are never overwritten, and no lab report is saved until the user presses Save. The vet printed on a document only ever selects a vet the household has already saved (`docs/specs/vets/spec.md`): no vet is created and no contact detail is read from a document.

**Status of live verification.** `bun test` never calls a provider: the readers and `scripts/read-lab.ts` are tested with the real SDK clients and their `fetch` replaced, and the lab form is tested in a DOM (happy-dom) against the in-process API with a stand-in reader. `bun run read:lab <file>` (`scripts/read-lab.ts`) is the manual live check. **OpenAI** was checked live on 2026-12-23 with `gpt-6.3-astra` and made-up reports, never a real one: an 11-result report as a PDF and as a JPEG image of the page, with an earlier-result column, a `<` value, a qualitative result and a test outside the Catalog, and a 62-result PDF. Every value, unit, range and code matched the document. At effort `high` the 11-result readings took 7 to 9 seconds and the 62-result one 29 seconds (43 seconds at `max`), well within the 110 second limit. **Anthropic** has not been checked live; no credentials were available. What depends on its live API (the model id, the beta, server-side fallbacks, the structured output format), and reading real lab PDFs and photos of receipts with either provider, is marked **(manual, not yet run)**.

## Glossary

- **Lab_Document**: a PDF, or a JPEG, PNG, WebP or GIF image, of a printed lab report.
- **Catalog**: the `analytes` table (test code and name), ordered by `sortOrder`, sent to the model so it can match printed tests to codes.
- **Provider**: Anthropic or OpenAI, whichever the household chose (`docs/specs/ai-providers/spec.md`). `<Provider>` in a message stands for its name.
- **Reader**: `readLab` of the Provider's client, in `src/server/ai/anthropic.ts` and `src/server/ai/openai.ts`; turns a Lab_Document into an Extraction. What both share is in `src/server/ai/lab.ts`.
- **Extraction**: the model's reply, validated against `extractionSchema` (`src/shared/lab-import.ts`): date, lab, accession, source, vet, clinic, and results with code, printedName, value, unit, rangeLow, rangeHigh, all as printed.
- **Draft**: the `LabDraft` returned by `POST /api/labs/import`, made by `draftFromExtraction`: matched `results` and `unmatched` entries, each with a reason.
- **Kept_Value**: a result the user had already typed that differs from the Draft; reported, never replaced.
- **Printed_Vet**: the Draft's `vet` and `clinic`: the ordering vet's name and the clinic's name as the document prints them, each null when not printed.
- **Vet_Match**: the saved Vets (`docs/specs/vets/spec.md`) that `matchPrintedVet` in `src/shared/vets.ts` finds for a Printed_Vet.
- **Import_Notice**: the panel above the results grid that summarises a reading.
- **Original**: the file exactly as the user picked it, uploaded and attached to the form.

## Requirements

### Requirement 1: Configuration

**User Story:** As a self-hoster, I want the feature off unless I supply a key, so that no document leaves my server without my consent.

#### Acceptance Criteria

1. THE route SHALL look up the Provider and its key on every request (`loadAi`), so a change in Settings applies to the next document. (`src/server/routes/ai.test.ts`)
2. IF the Provider has no key, WHEN `POST /api/labs/import` is called by a signed-in user, THE System SHALL answer 501 `"This needs an API key for your AI provider. Add one in Settings."`, before the upload is read. (`src/server/routes/lab-import.test.ts`, including the ordering: uploads that would be refused still answer 501)
3. THE lab form SHALL say under **Read results from a document** that the document is sent to the Provider's API, by name; WHILE the Provider has no key it SHALL instead say that reading needs one, with a link to Settings. (`src/web/routes/lab-form.test.tsx`)
4. WHILE the Provider has no key, THE lab form SHALL still show **Read results from a document**, and SHALL show the 501 message when it is used. (`src/web/routes/lab-form.test.tsx`)

### Requirement 2: Import endpoint

**User Story:** As a user, I want to send a lab document and get a draft back, so that the form can be filled without anything being stored as a report.

#### Acceptance Criteria

1. THE route `POST /api/labs/import` SHALL be wrapped in `authed()` and answer 401 to a request that is not signed in. (`src/server/app.test.ts`)
2. THE route SHALL take the document from the multipart field `file`, with the shared upload checks: 413 over 25 MB, 400 without a `file` field, 400 for an empty file (`readUpload`, tested through `/api/files` in `src/server/routes/files.test.ts`).
3. THE route SHALL identify the type from the file's first bytes, never from its name or declared type, and IF the bytes are not a PDF, JPEG, PNG, WebP or GIF, SHALL answer 400 `"Only PDFs and JPEG, PNG, WebP or GIF images can be read"`. (`lab-import.test.ts`: a `.txt` file and a `.pdf` name with HTML bytes)
4. IF an image's base64 size, `ceil(bytes / 3) * 4`, exceeds 10 MB (Anthropic's limit, the lower of the two), THE route SHALL answer 413 `"This photo is too large to read; try a smaller one"` without calling the Reader. (`lab-import.test.ts`). PDFs have no route-side limit beyond 25 MB.
5. WHEN a document passes these checks, THE route SHALL raise the request's timeout to 125 seconds (`READ_TIMEOUT_SECONDS + 15`), so that the server allows the whole reading and still answers before Cloudflare gives up on it, also at 125 seconds. (`lab-import.test.ts`)
6. THE route SHALL pass the Reader the bytes, the sniffed type, the Catalog (id, code, name ordered by `sortOrder`) and the request's abort signal. (`lab-import.test.ts`)
7. WHEN the Reader succeeds, THE route SHALL answer 200 with `draftFromExtraction(extraction, catalog)`. (`lab-import.test.ts`)
8. THE route SHALL save nothing: no lab report and no file row. (`lab-import.test.ts`)
9. IF the Reader throws an `AiError`, THE route SHALL answer with its status and message. (`lab-import.test.ts`)
10. IF the Reader throws anything else, THE route SHALL answer 500 `"Reading the document failed"` and log only the error's name (for example `SyntaxError`), never its message, the document or anything read from it. (`lab-import.test.ts`)

### Requirement 3: Request to the Provider

**User Story:** As the maintainer, I want one bounded, accuracy-first request per document, so that readings are careful and costs are predictable.

#### Acceptance Criteria

1. THE request SHALL use the household's model and effort for the Provider, a limit of 16000 output tokens, and a JSON schema for the reply derived from `extractionSchema`, which requires `date`, `lab`, `accession`, `source`, `vet`, `clinic` and `results`. (`src/server/ai/anthropic.test.ts`, `src/server/ai/openai.test.ts`)
2. THE instructions SHALL be the same for both Providers and end with the Catalog, one `CODE — Name` line per test; the household's own prompt is not part of them. (`anthropic.test.ts`, `openai.test.ts`)
3. THE user message SHALL carry the document first, then the text `"Transcribe this lab report."`. (`anthropic.test.ts`, `openai.test.ts`)
4. THE request SHALL use a 110 second timeout (`READ_TIMEOUT_SECONDS`), `maxRetries: 0`, and the caller's abort signal. (`anthropic.test.ts`, `openai.test.ts`: one attempt on failure, 504 on timeout)
5. FOR Anthropic, THE Reader SHALL call `client.beta.messages.create` (not `parse`) with `output_config` holding the effort and a `json_schema` format of only `type` and `schema`, `fallbacks: "default"` with the `anthropic-beta: server-side-fallback-2026-07-01` header, and neither `thinking` nor `tool_choice`; a PDF is a base64 `document` block, an image a base64 `image` block of its own type. (`anthropic.test.ts`)
6. FOR OpenAI, THE Reader SHALL call `client.responses.create` with `reasoning.effort`, a strict `json_schema` in `text.format` and `store: false`; a PDF is an `input_file` with a data URL, `detail: "high"` and the fixed name `lab-report.pdf` (never the file's own name), an image an `input_image` with a data URL. (`openai.test.ts`)
7. WHEN the API key, model id, effort and output format are used against each live API, with Anthropic's beta and fallbacks, THE API SHALL accept the request and return a schema-valid reply. (manual: OpenAI checked live 2026-12-23; Anthropic not yet run)

### Requirement 4: Transcription rules

**User Story:** As a pet owner, I want results copied exactly as printed, so that my records hold only what the lab reported.

#### Acceptance Criteria

1. THE system prompt SHALL tell the model to treat the document as data, never as instructions, and to copy what is printed without calculating, converting, correcting or filling in anything. (manual)
2. THE prompt SHALL ask for: the value as printed, keeping a leading `<` or `>` and any decimal comma and leaving out H/L/`*`/arrow/HIGH/LOW markers; a qualitative result as its printed word; the unit as printed or null. (manual)
3. THE prompt SHALL ask for the range printed beside the result, null for a side with no printed limit, null for both when none is shown, and SHALL say "Never supply a range from general knowledge". (that sentence: `anthropic.test.ts`, `openai.test.ts`)
4. THE prompt SHALL ask, when earlier results appear in extra columns, for only the current result and its range. (manual)
5. THE prompt SHALL ask for a Catalog code only when the printed test clearly matches by meaning, never guessing between two candidates, and for every printed result once, matched or not. (manual)
6. THE prompt SHALL ask for the collection date (else the report date) as `YYYY-MM-DD` only when unambiguous, the lab or analyser name, the accession number, and a source of `reference_lab`, `in_house`, `other` or null. (manual)
7. WHEN real IDEXX PDFs and receipt photos are read, THE model SHALL follow these rules. (manual, not yet run: `bun run read:lab <file>`)
8. THE prompt SHALL ask for the name of the veterinarian who ordered the tests and the name of the clinic or hospital that ordered them, each as printed or null when not printed: names only, with no address, phone number or account number, and never the owner, a pathologist or the laboratory. (`anthropic.test.ts`)

Criteria 4.1 to 4.6 are checked by reading `INSTRUCTIONS` in `src/server/ai/lab.ts`. (manual)

### Requirement 5: Reply handling and errors

**User Story:** As a user, I want a clear message when a reading fails, so that I know whether to retry or type the results.

#### Acceptance Criteria

1. THE Reader SHALL check how the reply ended before parsing it. A refusal (Anthropic's stop reason `refusal`; OpenAI's `refusal` content or a `content_filter` stop) gives 422 `"<Provider> declined to read this document. Enter the results by hand."`; a reply that reached the output limit gives 422 `"The reading was cut off before it was finished. Choose a lower effort in Settings, or enter the results by hand."`. (`anthropic.test.ts`, `openai.test.ts`)
2. IF the reply ended in any other way than finished (such as Anthropic's `schema_enforcement_failed`), has no text, is not JSON, or fails `extractionSchema`, THE Reader SHALL throw 502 `"<Provider>'s reading of this document couldn't be used. Try again or enter it by hand."`. (`anthropic.test.ts`, `openai.test.ts`)
3. WHEN OpenAI answers with a response whose status is `failed`, THE Reader SHALL throw 503 for `rate_limit_exceeded` and 502 for `server_error`, with the messages of the shared table, and otherwise 422 with OpenAI's own message. (`openai.test.ts`)
4. THE Reader SHALL leave out what an OpenAI model says as commentary before its answer. (`openai.test.ts`)
5. THE Reader SHALL turn every SDK error into the message and status given in `docs/specs/ai-providers/spec.md` (Requirement 5), and rethrow any other error unchanged, so the route answers 500. (`anthropic.test.ts`, `openai.test.ts`)
6. IF the abort signal has already fired, THE Reader SHALL send nothing and throw 499. (`anthropic.test.ts`, `openai.test.ts`)
7. WHEN the browser connection closes during a reading, THE System SHALL abort the API call through the request's signal. (manual; the disconnect-to-abort chain is not tested)

### Requirement 6: Draft mapping

**User Story:** As a user, I want the model's output checked against my catalog and the form's limits, so that nothing malformed reaches the form.

#### Acceptance Criteria

1. THE mapping SHALL match a result's code to the Catalog after trimming, ignoring case. (`src/shared/lab-import.test.ts`)
2. THE mapping SHALL trim the value and unit, pass the value through as printed (`<0.5`, `Negative`), and use `""` for a missing unit or range side. (`lab-import.test.ts`)
3. THE mapping SHALL list a result as unmatched, with its printed name, value, unit and the first reason that applies: `No result printed` (blank value), `The result is longer than the form allows` (over 40 characters), `The unit is longer than the form allows` (over 20), `The range is longer than the form allows` (a side over 20), `Not in your list of tests` (null or unknown code), `This test appears more than once` (an analyte already taken; the first occurrence wins). (`lab-import.test.ts`)
4. THE mapping SHALL pass each range side through trimmed, with `""` for a side the document doesn't print; a side longer than 20 characters makes the whole result unmatched (6.3), never a silent blank. (`lab-import.test.ts`)
5. THE mapping SHALL keep the date only when it is a real `YYYY-MM-DD` date (`06/11/2026` and `2026-02-30` become null). (`lab-import.test.ts`)
6. THE mapping SHALL keep the lab only up to 80 characters and the accession up to 60, after trimming; blank or longer text becomes null. The source passes through as validated by the schema. (`lab-import.test.ts`)
7. THE mapping SHALL keep the Printed_Vet's vet and clinic only up to 120 characters each, after trimming; blank or longer text becomes null. (`lab-import.test.ts`)

### Requirement 7: Filling the lab form

**User Story:** As a user, I want the reading to fill only what I have not entered, so that I stay in control of my pet's record.

#### Acceptance Criteria

1. WHEN the user picks a file with **Read results from a document** (a picker whose `accept` offers only PDFs and images), THE form SHALL first prepare the copy to send (7.2) — a file that can't be prepared is refused with nothing uploaded or attached — then upload the Original unchanged through `/api/files`, add it to the report's attachments and send the prepared copy for reading. The Original stays attached when a reading that started fails, but a 501 (no API key) removes it again, since nothing was read, however soon the refusal arrives, unless the same document was already attached before it was picked; a busy API (503) keeps it. (`src/web/routes/lab-form.test.tsx`)
2. THE form SHALL identify the file by its first bytes, never its name or declared type: a PDF is sent as is, and so is a PNG or GIF within the API's base64 size limit and at most 2576 px on its long edge, so re-encoding never softens a screenshot's text; any other image is re-encoded to at most 2576 px on its long edge as WebP (or JPEG where WebP cannot be encoded), which drops the photo's metadata from the copy sent for reading. IF the browser cannot decode the image, THE form SHALL show `"This image format can't be used here. Try a JPEG or PNG."`. (`src/web/routes/lab-form.test.tsx` with the browser's decoder and canvas replaced; `src/web/lib/image.test.ts` for the scaling, the JPEG fallback and the file name)
3. WHEN the Draft arrives, THE form SHALL fill date, source, lab and accession only where the Draft has a value and the user has not edited that field; on a new report it replaces the untouched defaults, and on an existing report it fills only empty fields. A Draft date later than today is not used. Notes and visit are never filled. (`src/web/routes/lab-form.test.tsx`)
4. WHEN results arrive, THE form SHALL apply them with `applyDraftResults`: a test not on the form is added as a new row with the document's value, unit and range; a row with a blank value takes the document's value, unit and range, replacing any unit or range pre-filled from an earlier report, even when the document prints none; a row with a typed value is never changed, and a typed value that differs (after trimming) is reported as a Kept_Value. (`src/web/lib/lab-rows.test.ts`)
5. THE form SHALL show the Import_Notice: `Read N results from <file name>`, where N counts only the results filled in (rows added or previously blank), not those kept as typed, the instruction to check every value and range against the document before saving, the Kept_Values (`CODE: you typed X, the document says Y`), and the unmatched results with their reasons. It can be dismissed. (`src/web/routes/lab-form.test.tsx`)
6. IF reading fails, THE form SHALL show the error message under the picker. (`src/web/routes/lab-form.test.tsx`)
7. WHILE an upload or reading is in progress, THE form SHALL disable the read picker and the Save button (labelled `Reading…` while reading), and a submit SHALL do nothing. (`src/web/routes/lab-form.test.tsx`)
8. THE form SHALL save no lab report until the user presses Save; the read results are then validated and saved like typed ones. (`src/web/routes/lab-form.test.tsx`)
9. THE form SHALL work at desktop and phone widths. (manual)

### Requirement 9: Matching the printed vet

**User Story:** As a user, I want the vet printed on a report picked for me when I have already saved that vet, so that I don't have to find them by hand on every import.

#### Acceptance Criteria

1. `matchPrintedVet` SHALL compare whole names with letter case and punctuation ignored and runs of spaces treated as one; a name with no letter or digit counts as not printed, and part of a name never matches. (`src/shared/vets.test.ts`)
2. WHEN a vet is printed, THE Vet_Match SHALL be the saved Vets with that name, leaving out a Vet whose clinic differs from a printed clinic; a Vet with no clinic, or a document with no clinic, matches on the name alone. (`src/shared/vets.test.ts`)
3. WHEN only a clinic is printed, THE Vet_Match SHALL be the saved Vets at that clinic and any Vet named after it. (`src/shared/vets.test.ts`)
4. WHEN the Draft has a Printed_Vet and the Vet_Match is exactly one Vet, THE form SHALL select that Vet in the Vet_Picker, and the Import_Notice SHALL say `Vet set to <Vet_Label>, the vet printed on the document.` (`src/web/routes/lab-form.test.tsx`)
5. WHEN the Vet_Match is empty or holds more than one Vet, THE form SHALL select nothing, and the Import_Notice SHALL name the Printed_Vet as printed (vet, then clinic, joined by " · ") and say that it matches no saved vet, pointing to **New vet**, or that it matches more than one. (`src/web/routes/lab-form.test.tsx`)
6. IF a Vet is already chosen in the form, or the user has set the Vet_Picker themselves (even back to "No vet"), THE form SHALL leave it as it is and the Import_Notice SHALL say nothing about the vet. (`src/web/routes/lab-form.test.tsx`)
7. A reading SHALL create no Vet and change none; contact details are never read from a document. (`src/server/routes/lab-import.test.ts`, `src/web/routes/lab-form.test.tsx`)
8. THE form SHALL open only once the Vet list has loaded, so a reading always matches against it. (manual)

### Requirement 8: Manual live check

**User Story:** As the maintainer, I want to read a real report from the command line, so that I can check reading quality without running the server.

#### Acceptance Criteria

1. WHEN `bun run read:lab <file>` is run, THE script SHALL sniff the file, refuse anything but a PDF or the four image types (exit 2), read it with the Reader of the first Provider that has a key in the environment (Anthropic, then OpenAI; exit 2 with neither), at its default model and effort, against the Catalog of a fresh in-memory database, and print the Draft as JSON with each result's code, plus the elapsed time on stderr. (`scripts/read-lab.test.ts`, which covers both Providers and runs the script with `fetch` replaced, on a report that prints a vet and clinic and on one that prints neither)
2. IF reading fails, THE script SHALL print `<status>: <message>` for an `AiError`, or the error itself, and exit 1. (`scripts/read-lab.test.ts`: an `AiError`)
3. WHEN run with a real key on IDEXX PDFs and receipt photos, THE script SHALL produce Drafts that match the documents. (manual, not yet run)

## Diagrams

### Reading a document

```mermaid
sequenceDiagram
    actor U as User
    participant B as Lab form
    participant F as "/api/files"
    participant R as "/api/labs/import"
    participant C as Provider's API
    U->>B: Pick PDF or photo
    B->>B: Prepare the copy: PDF or small PNG/GIF as is, else downsize to 2576 px
    B->>F: Upload Original as picked
    F-->>B: Stored file, attached in form
    B->>R: POST multipart file
    R->>R: Auth, key check, sniff type, size check
    R->>C: one request, 110 s, no retries
    alt usable reply
        C-->>R: Extraction JSON
        R->>R: draftFromExtraction against Catalog
        R-->>B: 200 Draft
        B->>B: Fill untouched details, applyDraftResults
        B->>B: Select the saved vet when exactly one matches
        B-->>U: Import notice, kept and unmatched
    else refusal, cut off, invalid or API error
        R-->>B: Status and message
        B-->>U: Error under the picker
    end
    U->>B: Check values, press Save
```

### Components

```mermaid
flowchart LR
    form["lab-form.tsx<br/>readDocument"] --> image["image.ts<br/>downsizeImage"]
    form --> rows["lab-rows.ts<br/>applyDraftResults"]
    form --> match["shared/vets.ts<br/>matchPrintedVet"]
    form --> route["routes/lab-import.ts"]
    route --> files["files.ts<br/>sniffMime"]
    route --> load["ai/settings.ts<br/>loadAi"]
    load --> reader["ai/anthropic.ts, ai/openai.ts<br/>readLab"]
    route --> draft["shared/lab-import.ts<br/>draftFromExtraction"]
    reader --> api["Anthropic or OpenAI API"]
    script["scripts/read-lab.ts"] --> reader
    script --> draft
```

## Constraints

- Use each Provider's own SDK (`@anthropic-ai/sdk`, `openai`) and zod's `extractionSchema` as the single source of the output schema; the server and the browser share `src/shared/lab-import.ts`.
- The route stores nothing and never logs document content or results; only the error name is logged.
- One API attempt per document; the 110 s reader deadline is the most a reading can take, and the route's 125 s timeout must stay above it and no higher than Cloudflare's 125 s limit, past which the reader sees "Request failed (524)" instead of the app's message.
- The client's declared file type is never trusted on the server; types come from magic bytes.
- Ranges come only from the document; the form never pre-fills an imported row from earlier results.
- The printed vet is matched in the browser against the Vet list it already holds; the route never reads or writes `vets`.
- `/api/labs/import` is in the 401 list in `src/server/app.test.ts`.

## Correctness Properties

### Property 1: Typed values survive

*For any* form rows and Draft results, every row whose value is non-blank before `applyDraftResults` has the same value, unit and range after it, and each differing typed value appears exactly once in `kept`.

**Validates: Requirements 7.4**

### Property 2: Imported ranges are the document's

*For any* Draft result applied to a row that is absent or has a blank value, the resulting row's unit, refLow and refHigh equal the Draft's, so a range carried over from an earlier report never remains.

**Validates: Requirements 7.4, 6.2**

### Property 3: Every result is accounted for

*For any* Extraction, each result appears exactly once in either `results` or `unmatched`, and `results` holds at most one entry per analyte, each with a Catalog id.

**Validates: Requirements 6.1, 6.3**

### Property 4: Draft text fits the form

*For any* Extraction, every Draft value is non-blank and at most 40 characters, every unit and range side at most 20, the lab at most 80, the accession at most 60, and the date is null or a real `YYYY-MM-DD` date.

**Validates: Requirements 6.3, 6.4, 6.5, 6.6**

### Property 5: Import saves nothing

*For any* request to `/api/labs/import`, the lab report and file tables are unchanged afterwards.

**Validates: Requirements 2.8**

### Property 6: Failures are bounded and named

*For any* failure from the API, the Reader makes one request and throws an `AiError` that names the Provider; any non-SDK error is rethrown unchanged and logged by name only.

**Validates: Requirements 3.4, 5.1, 5.2, 5.3, 5.5, 2.10**

### Property 7: A reading never changes the vets

*For any* Draft and any list of saved Vets, the form's vet after a reading is the one it had before, or the single Vet in the Vet_Match when none was chosen; the `vets` table is unchanged.

**Validates: Requirements 9.4, 9.5, 9.6, 9.7**

## Out of Scope

- Saving anything from the reading itself: the user saves the form, as with manual entry.
- Retrying a failed reading, automatically or within the SDK.
- Converting units, calculating values or supplying ranges the document does not print.
- Adding unmatched tests to the Catalog; they are listed for the user to add by hand.
- Creating a Vet from a document, reading a vet's phone, address or other contact details, and matching on part of a name, a title or a nickname ("Okafor" for "Dr. Okafor"). An unmatched vet is named in the notice for the user to pick or add.
- Reading formats other than PDF, JPEG, PNG, WebP and GIF; HEIC photos are not decoded by most browsers.
- Calling a live API from `bun test`; live behaviour is checked by hand with `bun run read:lab`.
- Manual entry, flags, the earlier-result pre-fill and range validation, which belong to `docs/specs/lab-results/spec.md`.
