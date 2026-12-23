import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import type { queries, within } from "@testing-library/react/pure";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mcpTokens } from "../../server/db/schema";
import { startApi } from "../../server/test-support";
import { settled, testQueryClient } from "../test-support";

// The AI agents card rendered in a DOM and wired to the real API in process.

let rtl: typeof import("@testing-library/react/pure");
let McpSettings: typeof import("./mcp-settings").McpSettings;
let page: ReturnType<typeof within<typeof queries>>;

const globals = globalThis as unknown as Record<string, unknown>;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  // Only the DOM comes from happy-dom; see lab-form.test.tsx.
  const native = {
    fetch,
    Request,
    Response,
    Headers,
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    setImmediate,
    clearImmediate,
    queueMicrotask,
    MessageChannel,
  };
  GlobalRegistrator.register({ url: "https://whiskerfile.test/settings" });
  Object.assign(globalThis, native);
  rtl = await import("@testing-library/react/pure");
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  ({ McpSettings } = await import("./mcp-settings"));
});

afterEach(async () => {
  // Before the DOM goes, after the last test.
  await settled(rtl.cleanup);
  globalThis.fetch = realFetch;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await GlobalRegistrator.unregister();
});

/** The card for a@example.com, with what its Copy buttons put on the clipboard. */
async function open(clipboard = true) {
  const api = await startApi();
  globalThis.fetch = ((path: string, init?: RequestInit) =>
    api.call(path, {
      method: init?.method,
      ...(typeof init?.body === "string" ? { raw: init.body } : {}),
    })) as unknown as typeof fetch;
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    value: clipboard ? { writeText: async (text: string) => void copied.push(text) } : undefined,
    configurable: true,
  });
  page = rtl.within(document.body);
  rtl.render(
    <QueryClientProvider client={testQueryClient()}>
      <McpSettings />
    </QueryClientProvider>,
  );
  const create = (name: string) => {
    rtl.fireEvent.change(page.getByLabelText("New token"), { target: { value: name } });
    rtl.fireEvent.click(page.getByRole("button", { name: "Create" }));
  };
  const press = (name: string) => rtl.fireEvent.click(page.getByRole("button", { name }));
  return { ...api, copied, create, press };
}

test("a new token is shown once, with the command that adds it to Claude Code", async () => {
  const { copied, create, press, db } = await open();
  expect(page.getByText("https://whiskerfile.test/mcp")).toBeTruthy();
  create("Claude Code on the laptop");
  await page.findByText("Copy the token now: it is not shown again.");

  press("Copy: Token");
  await page.findByRole("button", { name: "Copy: Token" });
  press("Copy: Add it to Claude Code");
  await rtl.waitFor(() => expect(copied).toHaveLength(2));
  const [token, command] = copied as [string, string];
  expect(token).toMatch(/^wf_[\w-]{43}$/);
  expect(command).toBe(
    `claude mcp add --transport http --scope user whiskerfile https://whiskerfile.test/mcp \\
  --header "Authorization: Bearer ${token}" \\
  --header "CF-Access-Client-Id: <client id>" \\
  --header "CF-Access-Client-Secret: <client secret>"`,
  );

  const row = await page.findByText(/a@example\.com · Created .* · Never used/);
  expect(row.parentElement!.textContent).toContain(`Claude Code on the laptop…${token.slice(-4)}`);
  expect((page.getByLabelText("New token") as HTMLInputElement).value).toBe("");

  // Revoking it takes the shown token away too: it no longer works.
  press("Revoke Claude Code on the laptop");
  await rtl.waitFor(() => expect(page.queryByText(/Never used/)).toBeNull());
  expect(page.queryByText(token)).toBeNull();
  expect(db.select().from(mcpTokens).all()).toEqual([]);
});

test("someone else's token is listed with its owner and can be revoked", async () => {
  const { call, token, db } = await open();
  const jwt = await token({ email: "b@example.com" });
  await call("/api/mcp-tokens", { method: "POST", body: { name: "Tablet" }, jwt });
  db.update(mcpTokens)
    .set({ lastUsedAt: Date.UTC(2026, 2, 4, 12) })
    .run();
  await settled(rtl.cleanup);
  rtl.render(
    <QueryClientProvider client={testQueryClient()}>
      <McpSettings />
    </QueryClientProvider>,
  );
  await page.findByText(/b@example\.com · Created .* · Last used Mar 4, 2026/);
  rtl.fireEvent.click(page.getByRole("button", { name: "Revoke Tablet" }));
  await rtl.waitFor(() => expect(page.queryByText(/b@example\.com/)).toBeNull());
  expect(db.select().from(mcpTokens).all()).toEqual([]);
});

test("a refused name, and a page that can't reach the clipboard, say what to do", async () => {
  const { create, press } = await open(false);
  create("   ");
  expect(await page.findByText("Name is required")).toBeTruthy();
  press("Copy: Server address");
  expect(await page.findByText("Select the text above to copy it.")).toBeTruthy();
});
