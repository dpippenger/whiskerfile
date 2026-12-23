import { expect, test } from "bun:test";
import { mcpTokens, users } from "../db/schema";
import { newToken, tokenUser } from "../mcp-tokens";
import { startApi } from "../test-support";
import type { McpTokenRow, NewMcpToken } from "./mcp-tokens";

test("a token is shown once, kept only as a hash, and listed for the whole household", async () => {
  const { call, token, db } = await startApi();
  const made = await call("/api/mcp-tokens", { method: "POST", body: { name: "  Laptop agent " } });
  expect(made.status).toBe(201);
  const { id, token: secret } = (await made.json()) as NewMcpToken;
  // 32 random bytes in base64url.
  expect(secret).toMatch(/^wf_[\w-]{43}$/);

  const [row] = db.select().from(mcpTokens).all();
  expect(row).toMatchObject({ id, name: "Laptop agent", last4: secret.slice(-4), lastUsedAt: null });
  expect(row!.hash).toBe(new Bun.CryptoHasher("sha256").update(secret).digest("hex"));
  expect(JSON.stringify(row)).not.toContain(secret);

  const other = await token({ email: "b@example.com" });
  await call("/api/mcp-tokens", { method: "POST", body: { name: "Phone" }, jwt: other });
  const list = (await (await call("/api/mcp-tokens")).json()) as McpTokenRow[];
  expect(list.map((t) => [t.name, t.owner])).toEqual([
    ["Phone", "b@example.com"],
    ["Laptop agent", "a@example.com"],
  ]);
  expect(Object.keys(list[0]!).sort()).toEqual(["createdAt", "id", "last4", "lastUsedAt", "name", "owner"]);

  // Anyone may revoke anyone's.
  expect((await call(`/api/mcp-tokens/${id}`, { method: "DELETE", jwt: other })).status).toBe(204);
  expect((await call(`/api/mcp-tokens/${id}`, { method: "DELETE", jwt: other })).status).toBe(404);
  expect(tokenUser(db, secret)).toBeNull();
});

test("a token needs a name of at most 60 characters", async () => {
  const { call, db } = await startApi();
  for (const name of ["", "   ", "x".repeat(61), 5, undefined]) {
    const res = await call("/api/mcp-tokens", { method: "POST", body: { name } });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { fields: object }).fields).toHaveProperty("name");
  }
  expect(db.select().from(mcpTokens).all()).toEqual([]);
});

test("a token names its owner, and its last use is noted at most once a minute", async () => {
  const { db } = await startApi();
  const user = db.insert(users).values({ email: "a@example.com", name: "a", createdAt: 1 }).returning().get();
  const { token, ...stored } = newToken();
  db.insert(mcpTokens)
    .values({ ...stored, userId: user.id, name: "t", createdAt: 1 })
    .run();
  const lastUsed = () => db.select().from(mcpTokens).get()!.lastUsedAt;

  expect(tokenUser(db, `${token}x`, 1_000)).toBeNull();
  expect(lastUsed()).toBeNull();
  expect(tokenUser(db, token, 1_000)).toEqual(user);
  expect(lastUsed()).toBe(1_000);
  tokenUser(db, token, 60_999);
  expect(lastUsed()).toBe(1_000);
  tokenUser(db, token, 61_000);
  expect(lastUsed()).toBe(61_000);
});
