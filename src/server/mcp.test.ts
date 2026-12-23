import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, spyOn, test } from "bun:test";
import { createMcpAuthenticator } from "./auth";
import { files, users } from "./db/schema";
import { mcpRoutes } from "./mcp";
import { DOCUMENT_TIMEOUT_SECONDS } from "./documents";
import { dispatch, startApi } from "./test-support";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
type Content = { type: string; text: string };

/** The app with a token of a@example.com's, reached the way an agent does: through an Access service token. */
async function setup() {
  const api = await startApi();
  const made = await api.call("/api/mcp-tokens", { method: "POST", body: { name: "test" } });
  const { id, token: bearer } = (await made.json()) as { id: number; token: string };
  const jwt = await api.token({ common_name: "abc123.access", sub: "" });
  const headers = { Authorization: `Bearer ${bearer}`, "Cf-Access-Jwt-Assertion": jwt };

  /** Asks for the tool list without an MCP client, to see the plain HTTP answer. */
  const post = (headers: Record<string, string>) =>
    api.fetch(
      new Request("http://whiskerfile.test/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );

  /** A connected client, speaking the 2025 protocol or the 2026 one. */
  const connect = async (mode: "legacy" | "auto" = "auto") => {
    const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://whiskerfile.test/mcp"), {
        requestInit: { headers },
        fetch: (url, init) => api.fetch(new Request(url, init)),
      }),
    );
    const use = async (name: string, args: object = {}) => {
      const result = await client.callTool({ name, arguments: { ...args } });
      return { isError: result.isError ?? false, content: result.content as Content[] };
    };
    return { client, use };
  };
  return { ...api, id, bearer, jwt, headers, post, connect };
}

test("a request needs both a Cloudflare Access token and one of the app's own", async () => {
  const { token, post, call, id, bearer, jwt, otherKey, db } = await setup();
  const Authorization = `Bearer ${bearer}`;
  const access = "Cf-Access-Jwt-Assertion";
  const refused: Record<string, string>[] = [
    {},
    { Authorization },
    { [access]: jwt },
    { [access]: await token({ email: "a@example.com" }) },
    { [access]: jwt, Authorization: "Bearer wf_wrong" },
    { [access]: jwt, Authorization: "Bearer " },
    { [access]: jwt, Authorization: `Basic ${bearer}` },
    { [access]: "not-a-jwt", Authorization },
    { [access]: await token({ common_name: "abc" }, { aud: "another-app" }), Authorization },
    { [access]: await token({ common_name: "abc" }, { exp: "-1m" }), Authorization },
    { [access]: await token({ common_name: "abc" }, { key: otherKey }), Authorization },
    // Signed by Cloudflare, but for neither a person nor a service token.
    { [access]: await token({ sub: "x" }), Authorization },
    { [access]: await token({ common_name: "" }), Authorization },
  ];
  for (const headers of refused) {
    const res = await post(headers);
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe("Bearer");
  }

  expect((await post({ [access]: jwt, Authorization })).status).toBe(200);
  // A person's Access token will do as well; the app's token still says who it is.
  expect((await post({ [access]: await token({ email: "b@example.com" }), Authorization })).status).toBe(200);
  expect(db.select().from(users).all()).toHaveLength(1);
  // An app token opens nothing but the MCP server.
  expect((await call("/api/pets", { jwt, headers: { Authorization } })).status).toBe(401);
  expect((await call("/api/pets", { jwt: null, headers: { Authorization } })).status).toBe(401);
  // Another site's page can't use it either.
  expect((await post({ [access]: jwt, Authorization, "Sec-Fetch-Site": "cross-site" })).status).toBe(403);

  await call(`/api/mcp-tokens/${id}`, { method: "DELETE" });
  expect((await post({ [access]: jwt, Authorization })).status).toBe(401);
});

test("in dev mode only the app's token is needed", async () => {
  const { ctx, db, bearer } = await setup();
  const routes = mcpRoutes(ctx, createMcpAuthenticator(db, { mode: "dev" }));
  const upload = (headers: Record<string, string>) => {
    const body = new FormData();
    body.append("file", new File([PNG], "a.png"));
    return dispatch(routes, new Request("http://localhost/mcp/files", { method: "POST", body, headers }));
  };
  expect((await upload({})).status).toBe(401);
  expect((await upload({ Authorization: `Bearer ${bearer}` })).status).toBe(201);
});

for (const [mode, version] of [
  ["legacy", "2025-11-25"],
  ["auto", "2026-07-28"],
] as const) {
  test(`a client on protocol ${version} finds the tools and uses them`, async () => {
    const { connect, timeouts } = await setup();
    const { client, use } = await connect(mode);
    expect(client.getNegotiatedProtocolVersion()).toBe(version);
    expect(client.getInstructions()).toContain("Never invent");

    const added = await use("save_pet", { name: "Mochi", species: "cat" });
    expect(added.isError).toBe(false);
    expect(JSON.parse(added.content[0]!.text)).toMatchObject({ added: "pet", record: { id: 1, name: "Mochi" } });

    const image = await use("upload_file", { name: "receipt.png", content: PNG.toBase64() });
    const { fileId } = JSON.parse(image.content[0]!.text) as { fileId: number };
    const read = await use("read_document", { fileId });
    expect(read.content[1]).toMatchObject({ type: "image", mimeType: "image/png", data: PNG.toBase64() });

    // A refusal is an answer the model can act on, not a failed request.
    expect(await use("get_pet", { petId: 9 })).toMatchObject({
      isError: true,
      content: [{ text: "There is no pet 9. See list_pets." }],
    });
    // Time for the slowest document, on every request.
    expect(timeouts.length).toBeGreaterThan(0);
    expect(timeouts.every((seconds) => seconds > DOCUMENT_TIMEOUT_SECONDS)).toBe(true);
    await client.close();
  });
}

test("every tool says whether it reads, changes or deletes, and describes each argument", async () => {
  const { connect } = await setup();
  const { client } = await connect();
  const { tools } = await client.listTools();
  const hints = (name: string) => tools.find((t) => t.name === name)!.annotations;
  expect(hints("list_visits")).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });
  // Saving can replace what is there; uploading only adds.
  expect(hints("save_visit")).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false });
  expect(hints("upload_file")).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
  expect(hints("delete_record")).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });

  type Schema = { description?: string; properties?: Record<string, Schema>; items?: Schema; anyOf?: Schema[] };
  /** The path of every argument without a description, however deep. */
  const undescribed = (schema: Schema, path: string): string[] => [
    ...Object.entries(schema.properties ?? {}).flatMap(([name, field]) => [
      ...(field.description ? [] : [`${path}.${name}`]),
      ...undescribed(field, `${path}.${name}`),
    ]),
    ...[...(schema.anyOf ?? []), ...(schema.items ? [schema.items] : [])].flatMap((s) => undescribed(s, path)),
  ];
  for (const tool of tools) {
    expect(tool.title).toBeTruthy();
    expect(tool.inputSchema.additionalProperties).toBe(false);
    expect(undescribed(tool.inputSchema as Schema, tool.name)).toEqual([]);
  }
  expect(tools.find((t) => t.name === "delete_record")!.description).toContain("A pet can't be deleted here");
  await client.close();
});

test("a failure inside the server gives no details, in the answer or in the log", async () => {
  const { connect, ctx } = await setup();
  const { client, use } = await connect();
  ctx.sqlite.run("drop table vets");
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    const { isError, content } = await use("list_vets");
    expect(isError).toBe(true);
    expect(content[0]!.text).toStartWith("Something went wrong on the server.");
    expect(log.mock.calls).toEqual([[expect.stringMatching(/^MCP tool list_vets failed: \w+$/)]]);
  } finally {
    log.mockRestore();
  }
  await client.close();
});

test("a file sent to /mcp/files is stored under the token's owner, within the same limits as the app's", async () => {
  const { fetch, headers, db } = await setup();
  const send = (file: File, extra: Record<string, string> = {}, field = "file") => {
    const body = new FormData();
    body.append(field, file);
    return fetch(
      new Request("http://whiskerfile.test/mcp/files", { method: "POST", body, headers: { ...headers, ...extra } }),
    );
  };
  const res = await send(new File([PNG], "receipt.png"));
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({ fileId: 1, name: "receipt.png", type: "image/png", sizeBytes: PNG.length });
  expect(db.select().from(files).get()).toMatchObject({ id: 1, uploadedBy: 1 });

  expect((await send(new File([PNG], "a"), {}, "other")).status).toBe(400);
  expect((await send(new File([], "a"))).status).toBe(400);
  expect((await send(new File([PNG], "a"), { "Content-Length": String(30 * 1024 * 1024) })).status).toBe(413);
  const refused = await send(new File([PNG], "a"), { Authorization: "Bearer wf_wrong" });
  expect(refused.status).toBe(401);
  expect(refused.headers.get("WWW-Authenticate")).toBe("Bearer");
});
