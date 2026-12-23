# Requirements Document: AI Providers

## Introduction

Reading a lab document worked only with Anthropic, with the key in an environment variable and the model and effort fixed in code. A household that uses OpenAI, or wants another model, had to change the deployment. AI Providers lets a household choose its provider in Settings, with the API key, model, effort and the assistant's prompt. Lab document reading (`docs/specs/lab-document-import/spec.md`) uses whichever is chosen; so does the chat that answers questions about a pet (`docs/specs/pet-chat/spec.md`), which is what the prompt is for.

These decisions shape the feature:

- One choice for the household, not one per person. Anyone who can sign in may change it, as with the rest of Settings.
- The model is free text with suggestions from the provider, so a new model never needs a release of Whiskerfile.
- API keys are not in the database, because every household member can download a snapshot of it. They are in one file in the data directory that a backup doesn't copy, so they have to be entered again when a backup is restored without that directory.
- The browser learns of a key only where it comes from and its last 4 characters. There is no way to read a key back.
- A failure says what the user can do about it, and names the provider.

**Status of live verification.** `bun test` never calls a provider: the clients are tested with the real SDKs and their `fetch` replaced. **OpenAI** was checked by hand against the live API on 2026-12-23 with made-up documents: reading a PDF and a photo with the default model and effort, the model list, a refused key, an unknown model, an effort and a model that don't go together, and a damaged PDF and image. Not checked live there: an account without credit, rate limiting, a refusal and a cut-off reply. **Anthropic** has not been checked live; no credentials were available. What depends on its live API is marked **(manual, not yet run for Anthropic)**.

Where a criterion is proven by a test, the test file is named. Criteria checked only by hand are marked "(manual)".

## Glossary

- **Provider**: `anthropic` or `openai` (`AI_PROVIDERS` in `src/shared/ai.ts`), shown as Anthropic and OpenAI.
- **Effort**: how hard the model may think, one of the Provider's `EFFORTS`: `low` to `max`, and for OpenAI also `none`. Not every model takes every level.
- **Prompt**: what the assistant is told before it answers about a pet. `DEFAULT_PROMPT` unless the household wrote its own.
- **Ai_Settings**: the one row of `ai_settings`: the chosen Provider, each Provider's own model and Effort, and the Prompt (null follows `DEFAULT_PROMPT`). No row means every default.
- **Saved_Key**: a key entered in Settings, in `<Data_Dir>/ai-keys.json`.
- **Environment_Key**: `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`.
- **Ai_Client**: what the app asks of a Provider, the same for each (`src/server/ai/provider.ts`): read a lab document, answer a question about a pet, list the models.
- **Ai_Error**: a failure with a message for the user and the HTTP status to answer with.
- **Ai_Card**: the **AI provider** card in Settings (`src/web/components/ai-settings.tsx`).

## Requirements

### Requirement 1: The household's settings

**User Story:** As a pet owner, I want to choose the AI provider and model my household uses, so that I can use the account I already have.

#### Acceptance Criteria

1. WHILE nothing has been saved, THE System SHALL use Anthropic, `claude-opus-5-6` for Anthropic, `gpt-6.3-astra` for OpenAI, Effort `high` for both, and `DEFAULT_PROMPT`. (`src/server/routes/ai.test.ts`)
2. WHEN a signed-in user sends `PUT /api/ai/settings` with a Provider, model, Effort and Prompt, THE System SHALL save them for the household and leave the other Provider's model and Effort as they were, so switching back finds them unchanged. (`ai.test.ts`)
3. IF the model is empty, longer than 100 characters or holds anything but printable ASCII without spaces, the Effort is not one of the Provider's, or the Prompt is longer than 20,000 characters, THE System SHALL answer 400 naming each field. (`ai.test.ts`)
4. WHEN the Prompt is null, empty or the same as `DEFAULT_PROMPT`, THE System SHALL store null, so a later improvement to the default reaches every household that never changed it. (`ai.test.ts`)
5. THE System SHALL read the settings and the key on every request that uses them (`loadAi`), so a change applies at once. (`ai.test.ts`)

### Requirement 2: API keys

**User Story:** As the operator, I want API keys kept out of reach of the browser, the logs and the backups, so that a key can't leak through them.

#### Acceptance Criteria

1. WHEN a signed-in user sends `PUT /api/ai/keys/:provider`, THE System SHALL trim the key and save it as that Provider's Saved_Key, leaving the other's as it was. (`ai.test.ts`)
2. IF the trimmed key is shorter than 20 or longer than 500 characters, or holds whitespace, control characters or anything outside printable ASCII, THE System SHALL answer 400 without repeating it. (`ai.test.ts`)
3. THE System SHALL keep Saved_Keys in one file with mode 0600, written under a partial name and renamed. (`ai.test.ts`; the renaming manual)
4. THE System SHALL never write a key to the database or a backup. (`ai.test.ts`, `src/server/backup.test.ts`)
5. THE System SHALL use the Saved_Key where there is one, and otherwise the Environment_Key; `DELETE /api/ai/keys/:provider` forgets the Saved_Key. (`ai.test.ts`)
6. THE replies SHALL hold of a key only its source (`settings` or `environment`) and its last 4 characters. (`ai.test.ts`)
7. IF the key file is damaged, THE System SHALL treat it as holding no keys, and saving a key SHALL repair it. (`ai.test.ts`)
8. IF the Provider in the path is unknown, THE System SHALL answer 404. (`ai.test.ts`)

### Requirement 3: Models a key can use

**User Story:** As a pet owner, I want to see the models my key can use, so that I don't have to look up their exact names, and learn at once when a key is refused.

#### Acceptance Criteria

1. WHEN a signed-in user requests `GET /api/ai/models/:provider`, THE System SHALL ask that Provider with its own key, whether or not it is the chosen one, and answer with the model ids, newest first. (`ai.test.ts`, `src/server/ai/anthropic.test.ts`, `src/server/ai/openai.test.ts`)
2. FOR Anthropic, THE System SHALL ask for the longest page there is (1,000 models), so that one request holds them all, and leave out retired models. (`anthropic.test.ts`)
3. FOR OpenAI, THE list SHALL hold only ids that name a chat model, as far as the id tells: those starting with `gpt-`, `chat-`, `chatgpt-` or `o` and a digit, and fine-tuned ones, without the audio, realtime, live, transcription, speech, image and search models. It SHALL also leave out GPT-4 and older, which refuse a request that names an Effort. (`openai.test.ts`; checked live 2026-12-23)
4. THE request SHALL be made once, with a 15 second limit. (`anthropic.test.ts` for one request; `ai.test.ts` for the route's own timeout)
5. IF there is no key, THE System SHALL answer 501 `"This needs an API key for your AI provider. Add one in Settings."`. (`ai.test.ts`)

### Requirement 4: The Settings card

**User Story:** As a pet owner, I want one place in Settings for all of this, so that I can set it up without touching the server.

#### Acceptance Criteria

1. THE Ai_Card SHALL say that lab documents and the records the assistant looks up are sent to the selected Provider's API, by name, and billed to the household's account there. (`src/web/components/ai-settings.test.tsx`)
2. WHEN **Save** is pressed, THE Ai_Card SHALL save a typed key first, then the Provider, model, Effort and Prompt; it SHALL then empty the key field and say where the key in use comes from and how it ends. (`ai-settings.test.tsx`)
3. IF a field is invalid, THE Ai_Card SHALL say so beside it and send nothing. (`ai-settings.test.tsx`)
4. WHEN another Provider is selected, THE Ai_Card SHALL show that Provider's model and Effort and drop a key typed for the first. (`ai-settings.test.tsx`)
5. WHERE the selected Provider has a key, THE Ai_Card SHALL suggest its models in the model field, and IF the list can't be had, SHALL show the reason under the key. A new key is tried once, as soon as it is saved. (`ai-settings.test.tsx`)
6. WHERE a key is saved, THE Ai_Card SHALL offer **Remove key**. (`ai-settings.test.tsx`)
7. WHERE the Prompt is not the default, THE Ai_Card SHALL offer **Reset to default**, which takes effect with **Save**. (`ai-settings.test.tsx`)
8. WHILE nothing has been changed, THE Ai_Card SHALL follow what others in the household save, and **Save** SHALL be disabled. (`ai-settings.test.tsx` for the button; manual)
9. THE Ai_Card SHALL work at desktop and phone widths. (manual, checked at 1280 and 390 px)

### Requirement 5: Failures

**User Story:** As a pet owner, I want to know why something failed and what to do, so that I don't try again in vain.

#### Acceptance Criteria

1. THE System SHALL turn each error from a Provider's SDK into an Ai_Error (`apiError` in `src/server/ai/errors.ts`), after a single request, except in a chat, where the SDK tries a busy or unreachable Provider again twice. `<Provider>` is its name, `<reason>` the API's own message. (`anthropic.test.ts`, `openai.test.ts`)

| Error | Status | Message |
|---|---|---|
| the caller went away | 499 | The request was stopped. |
| timeout | 504 | `<Provider>` took too long to answer. Try again, or choose a lower effort in Settings. |
| 402, or type `billing_error` or `insufficient_quota` | 502 | `<Provider>` says this account can't pay for the request: `<reason>` |
| 400, 422 | 400 | `<Provider>` couldn't process this request: `<reason>`, and, when it is about the model or the effort: Check the model and effort in Settings. |
| 401 | 502 | `<Provider>` refused the API key. Check the key in Settings. |
| 403 | 502 | `<Provider>` doesn't allow this: `<reason>` Check the key and the model in Settings. |
| 404 | 502 | `<Provider>` doesn't offer this model to your account. Check the model in Settings. |
| 413 | 413 | This is too large for `<Provider>` to read. Try a smaller copy. |
| 429, 503, 529, or an error of those kinds in the middle of a stream | 503 | `<Provider>` is busy. Try again in a minute. |
| any other, or no reply | 502 | `<Provider>` couldn't be reached or failed. Try again later. |

2. THE message for a 401 SHALL not repeat the API's, because OpenAI's holds part of the key. (`openai.test.ts`)
3. WHEN anything fails, THE System SHALL log one line with the task and the kind of failure: an error's name, with the status, type and code the Provider gave, or the app's own words where it worked out the failure itself. It SHALL never log the Provider's words, a key or anything from a record, and nothing when it was the reader who stopped it. IF an error is not the SDK's, it SHALL answer 500. (`src/server/ai/errors.test.ts`, `ai.test.ts`, `src/server/routes/lab-import.test.ts`)
4. WHEN the live APIs refuse a key, a model or an Effort, THE System SHALL show the messages above. (manual: OpenAI checked live 2026-12-23; not yet run for Anthropic)

## Diagrams

```mermaid
flowchart LR
    card["ai-settings.tsx"] --> routes["routes/ai.ts"]
    lab["routes/lab-import.ts"] --> load["ai/settings.ts<br/>loadAi"]
    routes --> load
    load --> row["ai_settings row"]
    load --> keys["ai/keys.ts<br/>ai-keys.json"]
    load --> env["Environment_Key"]
    load --> connect["ai/connect.ts<br/>connectAi"]
    connect --> anthropic["ai/anthropic.ts"]
    connect --> openai["ai/openai.ts"]
```

## Constraints

- Use each Provider's own SDK, `@anthropic-ai/sdk` and `openai`; what they share is written once, in `src/server/ai/lab.ts` and `src/server/ai/errors.ts`.
- Routes reach a Provider only through `loadAi` or `clientFor`, never through the environment's keys directly.
- The key file is read and written synchronously, so two saves at the same moment can't lose each other's key.
- OpenAI is asked not to store responses (`store: false`).
- `/api/ai/*` is in the 401 lists in `src/server/app.test.ts`.
- Tests never call a Provider: `startApi` takes a stand-in (`fakeAi`).

## Correctness Properties

### Property 1: A key never leaves the server

*For any* key saved or set in the environment and any reply from `/api/ai/settings` or `/api/ai/keys/:provider`, the reply holds at most the key's last 4 characters.

**Validates: Requirements 2.2, 2.6**

### Property 2: A key is never backed up

*For any* Saved_Key and any backup run, no file in the backup folder contains the key.

**Validates: Requirements 2.4**

### Property 3: Switching loses nothing

*For any* sequence of saves, each Provider's model and Effort are those last saved for that Provider.

**Validates: Requirements 1.2**

### Property 4: The default prompt stays current

*For any* household that never wrote its own Prompt, the Prompt in use is the running version's `DEFAULT_PROMPT`.

**Validates: Requirements 1.4**

## Out of Scope

- Providers other than Anthropic and OpenAI, other hosts of their models, and compatible APIs at another address.
- Settings, keys or spending limits per person, and restricting who may change them.
- Encrypting the key file. Whoever can read the data directory can read the records as well.
- Checking before saving that a model exists or takes the chosen Effort; the Provider says so when it is used.
- The chat that uses the Prompt: see `docs/specs/pet-chat/spec.md`.
