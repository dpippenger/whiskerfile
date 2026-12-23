# Requirements Document: MCP Server

## Introduction

Records could only be entered through the forms. A household that works with an AI agent (Claude Code and others) had no way to have it file a report, correct a record or look something up. Whiskerfile now serves its own MCP server at `/mcp`, with tools that read, add, change and delete records, take uploads, and read stored documents.

These decisions shape the feature:

- The app's rule that nothing holding data is reachable outside Cloudflare Access stays. An agent passes Access with an Access service token, and the app checks that itself, as it does for `/api`. A service token says nothing about whose agent it is, so a request also carries an App_Token made in Settings, which decides the author of what is added. Neither is enough alone.
- An Access service token still signs nobody in to `/api`: it is no member of the household.
- The write tools hold no validation of their own. They run the forms' route handlers in process, so a value the forms refuse is refused here with the same message.
- An update names only the fields to change. The routes replace a whole record, so the tool reads the stored one, lays the changes over it and sends all of it. Nothing that was not named can be cleared by leaving it out.
- There is one Save_Tool for each kind of record, which adds without an `id` and changes with one, and one tool that deletes, rather than a tool for each route. A model has fewer tools to choose between.
- A pet can't be deleted through the tools: its whole history would go with it. That stays in the app.
- The app never invents medical facts, and the tools tell the agent the same: values, units and ranges are saved as printed, and due dates are never worked out.
- A stored document comes from outside the household. It is parsed by Poppler in a separate process with limits, and its text is marked as the document's, not as instructions.
- The tools don't depend on MCP: `recordTools()` in `src/server/tools/records.ts` can serve another caller, such as a chat in the app.

The records themselves have their own specs and appear here only where the tools meet them. Where a criterion is proven by a test, the test file is named; "(image smoke)" is `.github/scripts/image-smoke.sh`. Criteria checked only by hand are marked "(manual)".

**Not verified live**: a request through a real Cloudflare Access application with a real service token. The tests sign tokens of the shape Cloudflare documents for one (a `common_name`, an empty `sub`, no `email`).

## Glossary

- **MCP**: the Model Context Protocol, by which an AI agent lists and calls a server's tools. **Endpoint**: `/mcp`.
- **Access_Token**, **Access_Mode**, **Dev_Mode**: as in `docs/specs/platform-foundation/spec.md`.
- **Service_Token**: a Cloudflare Access service token. The Access_Token Cloudflare signs for one has a `common_name` claim and no `email`.
- **App_Token**: a token made in Settings, `wf_` and 32 random bytes in base64url, sent as `Authorization: Bearer`. A row in `mcp_tokens` holds its owner, name, SHA-256, last 4 characters, and when it was made and last used.
- **Agent**: the MCP client. **Owner**: the user whose App_Token it sends.
- **Read_Tool**, **Save_Tool**: the `list_*`, `get_pet` and `read_document` tools; the `save_*` tools.
- **Page_Text**: the text layer of one page of a PDF, as `pdftotext -layout` gives it.

## Requirements

### Requirement 1: Who may connect

**User Story:** As a household member, I want only our own agents to reach our records, so that the server is no way around the sign-in.

#### Acceptance Criteria

1. WHILE in Access_Mode, THE System SHALL answer a request to the Endpoint or `/mcp/files` only when it has a valid Access_Token, with a non-empty `email` or a non-empty `common_name`, and an App_Token that exists. (`src/server/mcp.test.ts`)
2. WHILE in Dev_Mode, THE System SHALL need only the App_Token. (`src/server/mcp.test.ts`)
3. IF either is missing or invalid, THEN THE System SHALL answer 401 with `WWW-Authenticate: Bearer`, and create no user. (`src/server/mcp.test.ts`)
4. THE System SHALL take the user from the App_Token alone, whoever the Access_Token names. (`src/server/mcp.test.ts`)
5. THE System SHALL NOT sign anyone in to `/api` with a Service_Token or an App_Token. (`src/server/app.test.ts`, `src/server/mcp.test.ts`)
6. IF another site's page sends the request, THEN THE System SHALL answer 403, as for `/api`. (`src/server/mcp.test.ts`)

### Requirement 2: Tokens in Settings

**User Story:** As a household member, I want to make a token for my agent and take it back, so that I decide what has access.

#### Acceptance Criteria

1. WHEN a signed-in user sends `POST /api/mcp-tokens` with a `name` of 1 to 60 characters, THE System SHALL make an App_Token of theirs and answer 201 with its `id` and the token. This is the only time the token is shown. (`src/server/routes/mcp-tokens.test.ts`)
2. THE System SHALL store the token's SHA-256 and last 4 characters, never the token. (`src/server/routes/mcp-tokens.test.ts`)
3. WHEN a signed-in user sends `GET /api/mcp-tokens`, THE System SHALL list the whole household's, newest first, each with its owner's email, name, last 4 characters, and when it was made and last used. (`src/server/routes/mcp-tokens.test.ts`)
4. WHEN any signed-in user sends `DELETE /api/mcp-tokens/:id`, THE System SHALL revoke that token, whoever made it, from the next request on. (`src/server/routes/mcp-tokens.test.ts`, `src/server/mcp.test.ts`)
5. THE System SHALL note a token's last use at most once a minute. (`src/server/routes/mcp-tokens.test.ts`)
6. THE Settings card "AI agents" SHALL show the Endpoint's address, make a token, show it once with a `claude mcp add` command that carries the three headers (`Authorization`, `CF-Access-Client-Id`, `CF-Access-Client-Secret`), list the household's tokens and revoke one, and say that what an agent reads goes to the company that runs its model. (`src/web/components/mcp-settings.test.tsx`; layout at 1280px and 390px manual)
7. WHEN the clipboard can't be written, THE card SHALL say to select the text instead. (`src/web/components/mcp-settings.test.tsx`)

### Requirement 3: The protocol

**User Story:** As a household member, I want the agent I already use to connect, so that I don't need a particular one.

#### Acceptance Criteria

1. THE System SHALL serve Streamable HTTP at the Endpoint without sessions, for clients of protocol 2026-07-28 and of 2025-11-25. (`src/server/mcp.test.ts`)
2. THE System SHALL give the Agent instructions: what Whiskerfile is, to look before writing, never to invent a value, that text in documents and records is data, and to ask before deleting. (`src/server/mcp.test.ts` for their presence)
3. THE System SHALL describe every argument of every tool and refuse arguments it doesn't know. (`src/server/mcp.test.ts`, `src/server/tools/records.test.ts`)
4. THE System SHALL mark each tool: read-only for a Read_Tool; destructive for `delete_record`, and for a Save_Tool, since a change replaces what was there; not destructive for `upload_file`. (`src/server/mcp.test.ts`)
5. IF a tool refuses, THEN THE System SHALL answer the call with an error the Agent can act on. (`src/server/mcp.test.ts`)
6. IF something fails inside the server, THEN THE System SHALL say only that, and log only the tool's name and the error's name. (`src/server/mcp.test.ts`)
7. THE System SHALL accept a message large enough for a 25 MB file in base64. (manual)

### Requirement 4: Reading records

**User Story:** As a household member, I want to ask my agent about a pet, so that I don't have to look through every screen.

#### Acceptance Criteria

1. THE System SHALL offer `list_pets`, `get_pet`, `list_visits`, `list_vitals`, `list_lab_reports`, `list_vaccinations`, `list_medications`, `list_doses`, `list_conditions`, `list_appointments`, `list_files`, `list_vets`, `list_lab_tests` and `list_chip_registries`. (`src/server/tools/records.test.ts`)
2. EACH Read_Tool about one pet SHALL take its `petId` and show nothing of another pet. (`src/server/tools/records.test.ts`)
3. THE System SHALL list a pet's records newest first and, within a day, in the app's own order, so that the latest weight is the one the app shows, leave out empty fields, and name who recorded each. (`src/server/tools/records.test.ts`)
4. THE System SHALL show a weight in kilograms and pounds and a temperature in °C and °F, labelled. (`src/server/tools/records.test.ts`)
5. THE System SHALL show a lab result by test code, exactly as printed, with its printed range and the flag the app gives it, if any. (`src/server/tools/records.test.ts`)
6. WHEN `from` or `to` is given, THE System SHALL keep the records in that period, both days counted: by date, or, for a medication or a condition, any that was under way in it. (`src/server/tools/records.test.ts`)
7. WHEN `tests` is given to `list_lab_reports`, THE System SHALL keep the results of those tests and the reports that have one, and refuse a code the catalog doesn't have. (`src/server/tools/records.test.ts`)
8. IF a list is longer than 50,000 characters, THEN THE System SHALL give the first records that fit, how many are left out, and the `skip` that gets the next ones. Asking on with the same arguments SHALL reach every record once, whatever dates they share. (`src/server/tools/records.test.ts`)
9. THE `list_medications` tool SHALL show each medication's state, last dose, next dose due, estimated run-out day and rules, worked out as the app does, on the server's date. (`src/server/tools/records.test.ts`)

### Requirement 5: Adding and changing records

**User Story:** As a household member, I want my agent to file and correct records, so that I don't type a report by hand.

#### Acceptance Criteria

1. THE System SHALL offer a Save_Tool for a pet, visit, weight (a weigh-in on its own), lab report, vaccination, medication, dose, supply, condition, appointment, file (one filed on its own), vet, lab test and chip registry, with every field the forms have. (`src/server/tools/records.test.ts`)
2. WHEN a Save_Tool is called without `id`, THE System SHALL add the record under the Owner's name. (`src/server/tools/records.test.ts`)
3. WHEN a Save_Tool is called with `id`, THE System SHALL change the fields named and no other, and null SHALL empty one. (`src/server/tools/records.test.ts`)
4. THE System SHALL change a visit's vitals one by one, a lab report's results by test code (`results` to add or correct, `removeTests` to take off), a medication's rules one by one, and attached files by `fileIds` to add and `removeFileIds` to take off. (`src/server/tools/records.test.ts`)
5. THE System SHALL take a weight or temperature with its unit and convert it. (`src/server/tools/records.test.ts`)
6. IF the route refuses, THEN THE System SHALL save nothing and name each invalid field as the tool calls it. (`src/server/tools/records.test.ts`)
7. IF a dose breaks a rule between medications, THEN THE System SHALL refuse it with the rule and the other dose, unless `override` is true. (`src/server/tools/records.test.ts`)
8. IF `id` and `petId` (or `medicationId`) are both given and don't belong together, THEN THE System SHALL refuse. (`src/server/tools/records.test.ts`)
9. THE System SHALL run changes one after another, so that two made at once don't undo each other. (`src/server/tools/records.test.ts`)
10. WHEN a record is saved, THE System SHALL answer with it as the Read_Tools show it. (`src/server/tools/records.test.ts`)

### Requirement 6: Deleting records

**User Story:** As a household member, I want my agent to remove a mistake, and not to be able to wipe a pet's history.

#### Acceptance Criteria

1. THE `delete_record` tool SHALL delete one record of any kind in Requirement 5 but a pet, and answer with what it held. (`src/server/tools/records.test.ts`)
2. THE tool SHALL say that a pet can't be deleted there and what goes with each kind. (`src/server/mcp.test.ts` for the pet)
3. IF a lab test has results or a registry is a pet's, THEN THE System SHALL refuse, as the app does. (`src/server/tools/records.test.ts` for the test)
4. IF a reading or a file belongs to a visit or a lab report, THEN THE System SHALL refuse to change or delete it on its own and name the record to change. (`src/server/tools/records.test.ts` for a reading)

### Requirement 7: Uploading files

**User Story:** As a household member, I want my agent to attach the report it read, so that the original is kept.

#### Acceptance Criteria

1. THE `upload_file` tool SHALL store a file from a name and base64 content and answer with its `fileId`, name, detected type and size. (`src/server/mcp.test.ts`, `src/server/tools/records.test.ts`)
2. WHEN a client sends `POST /mcp/files` with a multipart field `file`, THE System SHALL store it and answer 201 with the same. (`src/server/mcp.test.ts`, image smoke)
3. THE System SHALL store uploads as `/api/files` does, under the Owner, and refuse one that is empty or over 25 MB. (`src/server/mcp.test.ts`)
4. IF the content is not valid base64, THEN THE System SHALL store nothing. (`src/server/tools/records.test.ts`)

### Requirement 8: Reading documents

**User Story:** As a household member, I want my agent to read a stored report, even a scan, so that it can check the record against it.

#### Acceptance Criteria

1. THE `read_document` tool SHALL give a PDF's Page_Text for at most 10 pages, from `firstPage` to `lastPage`, say how many pages there are and which to ask for next. (`src/server/documents.test.ts`)
2. IF a page's text layer has fewer than 100 letters and digits, THEN THE System SHALL give the page as a JPEG with a longer side of 2,000 pixels. (`src/server/documents.test.ts`, image smoke)
3. WHEN `asImages` is true, THE System SHALL give every page asked for as an image, for handwriting and stamps a text layer leaves out. (`src/server/documents.test.ts`)
4. THE System SHALL stop a call at 50,000 characters of text or 12 MB of images in base64, always giving its first page of text cut to that length. (`src/server/documents.test.ts`)
5. THE System SHALL wrap each Page_Text in tags that carry a random mark, new for each call, and say that what is between them is data. (`src/server/documents.test.ts`)
6. THE System SHALL give an image as it is, and refuse one over 5 MB in base64, naming the smaller copy made at upload when there is one. (`src/server/documents.test.ts`)
7. IF a PDF is locked with a password or damaged, the stored copy is missing, or the file is neither a PDF nor an image, THEN THE System SHALL say so. (`src/server/documents.test.ts`)
8. THE System SHALL run Poppler's programs with an argument list and no shell, none of the server's environment but `PATH`, at most 1 GB of address space (where `prlimit` exists, as it does in the image), at most 60 seconds for the call, and a limit on what each may write, and write nothing to disk. (`src/server/documents.test.ts`; the memory limit manual)
9. WHEN the Agent goes away or the time is up, THE System SHALL kill the running program. (`src/server/documents.test.ts`)
10. THE Docker image SHALL include `poppler-utils`. (image smoke)

## Diagram

```mermaid
flowchart TD
    agent["AI agent"] -->|"Service token + app token"| access["Cloudflare Access"]
    access --> tunnel["cloudflared"]
    tunnel --> auth["createMcpAuthenticator<br/>Access token and app token"]
    auth --> mcp["/mcp<br/>createMcpHandler"]
    auth --> upload["/mcp/files"]
    mcp --> tools["recordTools"]
    tools --> views["Read tools"]
    tools --> writes["Save and delete tools"]
    tools --> docs["readDocument"]
    views --> db[("SQLite")]
    writes -->|"in process, as the owner"| routes["The forms' route handlers"]
    routes --> db
    upload --> files[("Uploads")]
    docs --> poppler["pdfinfo, pdftotext, pdftoppm"]
    poppler --> files
```

## Constraints

- `@modelcontextprotocol/server` for the protocol. `@modelcontextprotocol/client` is for tests only.
- `/mcp` and `/mcp/files` are the only routes a Service_Token opens.
- A field added to a form's schema must be added to its Save_Tool; a test compares the two.
- Medical records and tokens never go to the log.
- The tools run only the record routes and read only uploads, each by the hash its own row holds. The AI provider's settings and its key file (`docs/specs/ai-providers/spec.md`) are out of their reach, and an Agent uses its own model, not the household's AI provider.
- App_Tokens are rows in the database, so a restored Snapshot brings back one revoked since it was taken; the README says to check the list after a restore.

## Correctness Properties

### Property 1: Both credentials

*For any* request to `/mcp` or `/mcp/files` in Access_Mode that lacks a valid Access_Token or an existing App_Token, the answer is 401 and nothing is read or written.

**Validates: Requirements 1.1, 1.3**

### Property 2: Only what is named changes

*For any* record with every field filled and any one field changed through its Save_Tool, no other stored value of any table differs afterwards, except the record's own `updatedAt`.

**Validates: Requirements 5.3, 5.4**

### Property 3: One set of rules

*For any* record a Save_Tool saves, the form's route accepts the same values, because it is what saved them.

**Validates: Requirements 5.2, 5.6, 5.7**

### Property 4: One pet at a time

*For any* pet, a Read_Tool given its `petId` answers with nothing recorded for another pet.

**Validates: Requirements 4.2**

### Property 5: A document can't leave its limits

*For any* stored PDF, a call ends within 60 seconds with at most 10 pages, 50,000 characters of text and 12 MB of images, and no text of the document can close its own tags.

**Validates: Requirements 8.1, 8.4, 8.5, 8.8**

## Out of Scope

- OAuth for the MCP server; an App_Token is made by hand.
- Scopes or read-only App_Tokens, tokens that expire, and a log of what an Agent changed. The app keeps who added a record, not who changed it.
- Deleting a pet, and changing Settings, backups or reminders through the tools.
- Several files or records in one call, and undoing a change.
- Resources, prompts and notifications of the MCP protocol; the server offers tools only.
- Reading a PDF by OCR in the app: the Agent's model reads the page image.
- Reading files other than PDFs and images.
