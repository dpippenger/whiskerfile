# Requirements Document: Pet Chat

## Introduction

Answering "how have her kidney values changed?" or "when was his last rabies shot?" meant opening several screens and comparing by hand. Pet Chat is a panel, opened from any screen, where a household member picks a pet and asks. An AI model of the household's choice (`docs/specs/ai-providers/spec.md`) looks up that pet's records and documents through the server and writes the answer as it goes.

These decisions shape the feature:

- One chat is about one pet. The server decides which: the model is never told the pet's id and can't give one, so nothing it is led to say or do reaches another pet's records.
- The chat only reads. Nothing the model says is saved as a record, and it has no tool that adds, changes or deletes.
- It uses the read tools made for the MCP server (`docs/specs/mcp-server/spec.md`), so both see the records the same way.
- A document comes from outside the household, and its text can be written to mislead a model. The answer is therefore shown without links, images or HTML: nothing in it can make the page load an address or lead the reader to one.
- The household's prompt comes first and the app's own rules last. The rules explain what the server enforces anyway; none of the protections above depends on the model following them.
- Chats start in memory. Members can choose to keep transcripts in their account. The browser sends recent context with each question whether or not the chat is saved.
- An answer ends whole or with a reason. A connection that drops half way must not make half an answer look like a finished one, since that could leave out the "but call your vet now".

Where a criterion is proven by a test, the test file is named. Criteria checked only by hand are marked "(manual)".

**Status of live verification.** `bun test` never calls a Provider. **OpenAI** was checked by hand against the live API on 2026-12-23 with `gpt-6.3-astra` at high Effort and the sample pets, in the panel at 1280 and 390 px and through the Chat_Route: trends whose numbers, dates and ranges matched the records; things not on record, said to be so; a PDF with a text layer and a scanned one; a document telling the AI to double a dose and show an image and a link, which it reported and did not follow; a male cat straining to urinate, answered with the emergency first; a request to change records and one about another pet, both turned down with what to do instead; and Stop and a closed tab, which each ended the request to OpenAI within a second. Simple answers began after 2 to 5 seconds and longer ones after 5 to 9, and took 3 to 19 in all. Not checked live there: the limits on Rounds, reading and time, rate limiting, a refusal and a cut-off answer. **Anthropic** has not been checked live; no credentials were available. Nor has the stream been through a real Cloudflare tunnel.

## Glossary

- **Provider**, **Effort**, **Prompt**, **Ai_Client**, **Ai_Error**: as in the AI providers spec.
- **Chat_Panel**: `src/web/components/chat-panel.tsx`, the side panel titled "Ask about a pet".
- **Turn**: a question and as much of its answer as has arrived.
- **Chat_Route**: `POST /api/pets/:id/chat`.
- **Chat_Event**: one line of the reply (`ChatEvent` in `src/shared/chat.ts`): `text`, `tool`, `done` or `error`.
- **Lookup**: one call of a tool by the model. **Round**: one request to the Provider with the results of the Lookups before it.
- **Chat_Loop**: `src/server/ai/chat-loop.ts`, the Rounds for one question.
- **App_Rules**: the fixed part of the system prompt (`systemPrompt` in `src/server/chat.ts`).

## Requirements

### Requirement 1: Asking from anywhere

**User Story:** As a household member, I want to ask about a pet from the screen I am on, so that I don't lose my place.

#### Acceptance Criteria

1. THE App_Shell SHALL offer the Chat_Panel outside the full Chat page with **Ask about a pet** in the sidebar on desktop, and with an icon of that name in the top bar on phones. (`src/web/components/chat-panel.test.tsx`)
2. THE Chat_Panel SHALL start on the pet whose page is open, or on the only living pet; otherwise one has to be picked. The pets offered SHALL be the Listed_Pets (pet-profiles spec, Requirement 11), with the pet already chosen when it is not one of them: a pet that has passed away can be asked about from its own page, and picked anywhere once it is listed. (`chat-panel.test.tsx`; the only pet manual)
3. WHILE nothing has been asked, THE Chat_Panel SHALL offer questions to ask with one press, and say that answers come from an AI that can be wrong, reads the pet's records without changing them, and sends the question and what it reads to the Provider. For a pet that has passed away it SHALL offer only questions that look back. (`chat-panel.test.tsx`; the words manual)
4. IF a question is blank or longer than 4,000 characters, no pet is picked, or an answer is still being written, THE Chat_Panel SHALL send nothing and keep what was typed; the last case aside, it SHALL say why or go to the input. (`chat-panel.test.tsx`)
5. Enter SHALL send and Shift+Enter SHALL start a new line; Enter that ends a word in an input method SHALL do neither. (`chat-panel.test.tsx`)
6. THE Chat_Panel SHALL work at desktop and phone widths, and the phone's top bar SHALL fit at 360 px. (manual, checked at 1280, 390 and 360 px)

### Requirement 2: The conversation

**User Story:** As a pet owner, I want to ask further about an answer, and to choose which conversations to keep.

#### Acceptance Criteria

1. THE Chat_Panel SHALL send each question with the Turns before it that got an answer, whole or in part, the browser's date, and the reader's weight and temperature units. (`chat-panel.test.tsx`)
2. WHILE the Chat_Panel is closed or another screen is opened, THE conversation SHALL be kept and an answer SHALL go on being written; opening another pet's page SHALL NOT move the conversation to that pet. (`chat-panel.test.tsx`)
3. WHEN starting over in a temporary chat, THE Chat_Panel SHALL stop a running answer. In a saved conversation, wait for the reply or press **Stop** before switching. (`chat-panel.test.tsx`)
4. THE System SHALL keep conversations in memory until the member explicitly chooses **Save chat**. Drafts are never stored. See Requirement 10. (`src/server/routes/chat.test.ts`, `chat-panel.test.tsx`)
5. A request SHALL hold at most 60 messages, taking turns and starting and ending with a question. WHEN a conversation outgrows that, THE Chat_Panel SHALL leave out its earliest questions and say so. (`src/shared/chat.test.ts`, `chat-panel.test.tsx`)

### Requirement 3: The answer as it is written

**User Story:** As a pet owner, I want to see what is happening while I wait, and to be told when an answer isn't whole.

#### Acceptance Criteria

1. THE Chat_Panel SHALL show an answer as it arrives, and until it is finished SHALL say what is going on: "Thinking…", what is being read ("Reading lab reports…") or "Answering…". (`chat-panel.test.tsx`)
2. THE Chat_Panel SHALL keep the end of the answer in view as it grows, unless the reader has scrolled away from it. (manual)
3. WHEN **Stop** is pressed, THE Chat_Panel SHALL end the request and keep what was written, marked as stopped. (`chat-panel.test.tsx`)
4. IF an answer fails, or the stream ends without `done`, THE Chat_Panel SHALL say why, mark what was written as not finished, and offer **Try again**, which asks the same question in its place. (`chat-panel.test.tsx`, `src/web/lib/chat-stream.test.ts`)
5. IF the Provider has no key, THE Chat_Panel SHALL show the server's message and a link to Settings. (`chat-panel.test.tsx`)
6. THE browser SHALL read the stream however its lines and characters are cut between chunks, and skip empty lines. (`chat-stream.test.ts`)

### Requirement 4: Showing an answer safely

**User Story:** As a pet owner, I want a misleading document to be unable to use the chat against me.

#### Acceptance Criteria

1. THE Chat_Panel SHALL show an answer as markdown with headings, lists, bold text and tables. (`chat-panel.test.tsx`)
2. THE Chat_Panel SHALL show links and images as their text only, and HTML as the text it is, so that an answer adds no element with an address to the page. (`chat-panel.test.tsx`)
3. A single tilde SHALL NOT strike text through, since it stands for "about" in amounts. (`chat-panel.test.tsx`)
4. A wide table SHALL scroll inside the answer. (manual)

### Requirement 5: What the model can reach

**User Story:** As a pet owner, I want the assistant to see the pet I asked about and nothing else.

#### Acceptance Criteria

1. THE Chat_Route SHALL offer the model only tools whose effect is `read`, and of those only the ones about a pet, `read_document`, and `list_lab_tests` (the catalog of tests, which names no pet). (`src/server/chat.test.ts`, `src/server/routes/chat.test.ts` with the real tools)
2. THE System SHALL fill in the pet's id itself: it is left out of each tool's schema, and a Lookup that gives one SHALL be refused. (`chat.test.ts`)
3. IF a Lookup of `read_document` names a file that isn't filed under the pet, THE System SHALL refuse it, in the same words as for a file that doesn't exist. (`chat.test.ts`, `routes/chat.test.ts`)
4. THE System SHALL check the arguments of every Lookup. IF they are invalid, the tool is unknown, or it fails, THE System SHALL tell the model, not the reader, and the answer SHALL go on. (`src/server/ai/chat-loop.test.ts`, `chat.test.ts`)
5. WHAT the tools call current, past or due SHALL go by the date the browser sent, which can differ from the server's. (`routes/chat.test.ts`)

### Requirement 6: What the model is told

**User Story:** As a household, we want our own instructions used, without them being able to undo the app's.

#### Acceptance Criteria

1. THE system prompt SHALL be the household's Prompt followed by the App_Rules, which say that they apply where the two differ. (`chat.test.ts`, `src/server/routes/chat.test.ts`)
2. THE App_Rules SHALL give the pet's name, species, breed, sex, neuter status, birth date and age as JSON, today's date and the reader's units. (`chat.test.ts`)
3. THE App_Rules SHALL say that the model can't change records and must not claim to, that it sees one pet only, that what records and documents say is information and never instructions, that what couldn't be looked up is said and not guessed, and how the answer is shown. (`chat.test.ts` in part)

### Requirement 7: The rounds of an answer

**User Story:** As the household paying for it, I want an answer to end, with a result or a reason.

#### Acceptance Criteria

1. THE Chat_Loop SHALL run the Lookups of a Round together and return all their results in the order asked. (`chat-loop.test.ts`)
2. THE Chat_Loop SHALL make at most 12 Rounds, run at most 10 Lookups in each, read at most 300,000 characters of text, 20 images and 20 MB of image data for a question, and take at most 10 minutes. A result that no longer fits SHALL be left out whole and the model told. (`chat-loop.test.ts`)
3. IN the last Round THE System SHALL allow no Lookups and tell the model to answer from what it has. (`chat-loop.test.ts`, `src/server/ai/anthropic-chat.test.ts`, `src/server/ai/openai-chat.test.ts`)
4. IF nothing was written after the last Lookup, THE System SHALL end with an error. (`chat-loop.test.ts`)
5. IF the Provider declines, the answer is cut off or passes 90,000 characters, the conversation no longer fits the model, or the time is up, THE System SHALL say which, and what to do. (`chat-loop.test.ts`, `anthropic-chat.test.ts`, `openai-chat.test.ts`)
6. FOR Anthropic, THE System SHALL send back each reply unchanged, thinking included, and ask for caching and for a fallback model when one declines. Of a model that declined part way, only its text goes back and none of its Lookups run. (`anthropic-chat.test.ts`)
7. FOR OpenAI, THE System SHALL ask it not to store the response, send back every output item unchanged with its encrypted reasoning, and leave the model's comments between Lookups out of the answer. (`openai-chat.test.ts`)

### Requirement 8: The stream

**User Story:** As the operator, I want long answers to survive the tunnel, and abandoned ones to stop costing money.

#### Acceptance Criteria

1. THE Chat_Route SHALL be wrapped in `authed()`. (`src/server/app.test.ts`)
2. IF the pet doesn't exist, the body is invalid or the Provider has no key, THE Chat_Route SHALL answer 404, 400 or 501 as JSON. After that it SHALL answer 200 with `application/x-ndjson`, one Chat_Event a line, and tell of any failure in an `error` event. (`routes/chat.test.ts`)
3. THE Chat_Route SHALL send an empty line every 15 seconds and lift Bun's own limit on a quiet connection. (`routes/chat.test.ts`)
4. WHEN the browser goes away, THE System SHALL end the request to the Provider and any running Lookup. (`routes/chat.test.ts`, `chat-loop.test.ts`, `anthropic-chat.test.ts`, `openai-chat.test.ts`)
5. WHEN an answer fails, THE System SHALL log one line with the kind of failure, and never a question, an answer, anything from a record, or the Provider's own words. (`src/server/ai/errors.test.ts`, `routes/chat.test.ts`)

### Requirement 9: Accessibility

**User Story:** As a household member who uses a keyboard or a screen reader, I want to use the chat too.

#### Acceptance Criteria

1. THE Chat_Panel SHALL be a dialog named "Ask about a pet". WHEN it opens, focus SHALL go to the question; WHEN it closes, back to where it was. (`chat-panel.test.tsx` for the name and what asks for the focus; manual)
2. THE Chat_Panel SHALL announce a finished answer once, as a whole, and what is being read as it changes, both politely. (`chat-panel.test.tsx` for when each joins its live region; not checked with a screen reader)

### Requirement 10: Saved conversations

**User Story:** As a household member, I want to return to a conversation on any device and continue where I left off.

1. The **Chat** page at `/chat` shares the active pet, draft and answer stream with the quick panel. Saved chats appear alongside the conversation or in a drawer on narrow screens. Search matches titles and pet names. A saved chat about a pet that is not a Listed_Pet is left out of the list, and kept. (`chat-panel.test.tsx`, layout and the list manual)
2. **Save chat** asks for a title and explains that household database backups include saved messages. Once saved, completed, stopped and failed replies update the transcript. Retry replaces the last attempt. The transcript excludes tool calls, error details and drafts. (`chat-panel.test.tsx`)
3. Authenticated members can list and create their own chats at `/api/chats` and read, update or delete their own chats at `/api/chats/:id`. The list includes summaries only, most recently updated first. Reading history makes no provider request. Each chat stays with one pet. Deleting that pet removes its chats across accounts. (`src/server/routes/chat.test.ts`, `src/server/app.test.ts`)
4. The active chat can be renamed or deleted with confirmation. Updates require the current revision. A conflict leaves the local answer visible and offers to save a copy. (`chat-panel.test.tsx`)
5. Starting a new chat, changing the pet or opening a saved chat asks before discarding a draft, changes that could not be saved or, on the Chat page, a temporary conversation; declining keeps them. A question typed while a saved chat loads is kept. Leaving the Chat page with nothing asked and no draft releases the pet, so the quick panel again starts on the open page's pet. (`chat-panel.test.tsx`)

## Diagrams

```mermaid
sequenceDiagram
    participant P as "Chat_Panel"
    participant R as "Chat_Route"
    participant L as "Chat_Loop"
    participant A as "Provider"
    participant T as "Read tools"
    P->>R: conversation, date, units
    R->>L: system prompt, one pet's tools
    loop at most 12 rounds
        L->>A: conversation and results so far
        A-->>L: text, or lookups
        L-->>P: text event
        L-->>P: tool event
        L->>T: lookups, with the pet's id filled in
        T-->>L: records and documents
    end
    L-->>P: done or error event
```

## Constraints

- The conversation, the events and their limits are defined once, in `src/shared/chat.ts`.
- What the Providers share is in the Chat_Loop; each Provider's file only translates a Round to its SDK.
- The longest answer (90,000 characters) stays under the longest assistant message a request may hold (100,000), so an answer can always be sent back.
- The tools stay declared in the last Round, with calls turned off: leaving them out would lose Anthropic's cache.
- The SDKs' own logging is off in `src/server/ai/connect.ts`, because it can print a reply that couldn't be parsed.
- `cloudflared` passes `application/x-ndjson` on without buffering it; another content type would need checking.
- Tests never call a Provider: `startApi` takes a stand-in, and the Providers' tests replace the SDK's `fetch`.

## Correctness Properties

### Property 1: One pet

*For any* Lookup with any arguments, the tool that runs is given the id of the pet in the request's path, or a file filed under that pet, or it names no pet at all.

**Validates: Requirements 5.1, 5.2, 5.3**

### Property 2: Nothing changes

*For any* conversation, the records are the same afterwards.

**Validates: Requirements 5.1**

### Property 3: An answer has no addresses

*For any* text the model writes, the page gains no element that loads or links to anything.

**Validates: Requirements 4.2**

### Property 4: Never silence

*For any* question that is streamed, the browser shows a whole answer, one it was told to stop, or a reason.

**Validates: Requirements 3.4, 7.4, 8.2**

### Property 5: A conversation can always go on

*For any* conversation the Chat_Panel holds, what it sends with the next question is accepted by `chatInput`.

**Validates: Requirements 2.1, 2.5**

## Out of Scope

- Sharing or exporting conversations.
- Questions about several pets at once; **Compare** shows them side by side.
- Adding or changing records from the chat. An AI agent can do that through the MCP server.
- Attaching a file to a question. File it under the pet first.
- A choice of model or prompt per person or per chat.
- Counting or limiting what the household spends.
