import { expect, test } from "bun:test";
import { decodeProtectedHeader, jwtVerify } from "jose";
import { openDb } from "./db";
import { pushKeys } from "./db/schema";
import { encryptPush, vapidKeys, webPush, type Bytes, type PushTarget } from "./push";

const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;
const base64url = (data: ArrayBuffer | Bytes) => Buffer.from(data as ArrayBuffer).toString("base64url");
const bytes = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));
const utf8 = (text: string) => new TextEncoder().encode(text);

/** An ECDH key pair from its base64url private scalar and uncompressed public point. */
async function keyPair(privateKey: string, publicKey: string): Promise<CryptoKeyPair> {
  const point = bytes(publicKey);
  const jwk = { kty: "EC", crv: "P-256", x: base64url(point.slice(1, 33)), y: base64url(point.slice(33)) };
  return {
    publicKey: await crypto.subtle.importKey("jwk", jwk, ECDH, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d: privateKey }, ECDH, true, ["deriveBits"]),
  };
}

async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, length: number) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/** What the browser does with a push message (RFC 8291, section 4): the plaintext, or a throw. */
async function decrypt(body: Bytes, device: CryptoKeyPair, auth: string): Promise<string> {
  const salt = body.slice(0, 16);
  const senderPublic = body.slice(21, 21 + body[20]!);
  const devicePublic = new Uint8Array(await crypto.subtle.exportKey("raw", device.publicKey));
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: await crypto.subtle.importKey("raw", senderPublic, ECDH, false, []) },
      device.privateKey,
      256,
    ),
  );
  const info = Buffer.concat([utf8("WebPush: info\0"), devicePublic, senderPublic]);
  const secret = await hkdf(bytes(auth), shared, info, 32);
  const key = await hkdf(salt, secret, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, secret, utf8("Content-Encoding: nonce\0"), 12);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: nonce },
      await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]),
      body.slice(21 + senderPublic.length),
    ),
  );
  expect(plain.at(-1)).toBe(2);
  return new TextDecoder().decode(plain.slice(0, -1));
}

/** A browser's side of a subscription, with keys of its own. */
async function subscribe(endpoint: string) {
  const keys = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
  const auth = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const target: PushTarget = {
    endpoint,
    p256dh: base64url(await crypto.subtle.exportKey("raw", keys.publicKey)),
    auth,
  };
  return { keys, auth, target };
}

test("the VAPID keys are generated once and kept", async () => {
  const { db } = openDb(":memory:");
  const first = await vapidKeys(db);
  const again = await vapidKeys(db);
  expect(again.publicKey).toBe(first.publicKey);
  expect(db.select().from(pushKeys).all()).toHaveLength(1);
  // The uncompressed P-256 point browsers subscribe with.
  const point = bytes(first.publicKey);
  expect(point).toHaveLength(65);
  expect(point[0]).toBe(4);
  // The stored private key is the one that matches it.
  const stored = JSON.parse(db.select().from(pushKeys).get()!.privateKey) as { x: string; y: string; d: string };
  expect(base64url(Buffer.concat([Uint8Array.of(4), bytes(stored.x), bytes(stored.y)]))).toBe(first.publicKey);
  expect(stored.d).toBeTruthy();
});

test("encryption reproduces the example of RFC 8291", async () => {
  // Section 5 and Appendix A: the keys, the salt and the message they must produce.
  const device: PushTarget = {
    endpoint: "https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV",
    p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
  };
  const sender = await keyPair(
    "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  );
  const body = await encryptPush(device, utf8("When I grow up, I want to be a watermelon"), {
    keys: sender,
    salt: bytes("DGv6ra1nlYgDCS1FRnbzlw"),
  });
  expect(base64url(body)).toBe(
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
      "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
      "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

test("each message uses a fresh key and salt, and only the device can read it", async () => {
  const device = await subscribe("https://fcm.googleapis.com/fcm/send/abc");
  const other = await subscribe("https://fcm.googleapis.com/fcm/send/def");
  const one = await encryptPush(device.target, utf8("Rabies due"));
  const two = await encryptPush(device.target, utf8("Rabies due"));
  expect(base64url(one)).not.toBe(base64url(two));
  expect(await decrypt(one, device.keys, device.auth)).toBe("Rabies due");
  expect(await decrypt(two, device.keys, device.auth)).toBe("Rabies due");
  // Another browser's keys, or the right keys with another secret, read nothing.
  await expect(decrypt(one, other.keys, other.auth)).rejects.toThrow();
  await expect(decrypt(one, device.keys, other.auth)).rejects.toThrow();
});

test("a message is posted to the push service encrypted and signed", async () => {
  const { db } = openDb(":memory:");
  const keys = await vapidKeys(db);
  const device = await subscribe("https://updates.push.services.mozilla.com/wpush/v2/gAAAA");
  const requests: { url: string; init: RequestInit }[] = [];
  const request = (async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return new Response(null, { status: 201 });
  }) as unknown as typeof fetch;
  const message = { title: "Miso: Rabies due", body: "In 7 days", url: "/pets/1/health" };

  expect(await webPush(keys, "", request).send(device.target, message, "riley@example.com")).toBe(201);
  expect(requests).toHaveLength(1);
  const { url, init } = requests[0]!;
  expect(url).toBe(device.target.endpoint);
  expect(init.method).toBe("POST");
  const headers = init.headers as Record<string, string>;
  expect(headers).toMatchObject({ "Content-Encoding": "aes128gcm", TTL: "86400" });
  expect(JSON.parse(await decrypt(init.body as Bytes, device.keys, device.auth))).toEqual(message);

  // The token is signed by the key the browser subscribed with, for this push service only.
  const [, token, key] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(headers.Authorization!)!;
  expect(key).toBe(keys.publicKey);
  const verifyKey = await crypto.subtle.importKey("raw", bytes(key!), { name: "ECDSA", namedCurve: "P-256" }, false, [
    "verify",
  ]);
  const { payload } = await jwtVerify(token!, verifyKey, { audience: "https://updates.push.services.mozilla.com" });
  expect(decodeProtectedHeader(token!)).toEqual({ typ: "JWT", alg: "ES256" });
  expect(payload.sub).toBe("mailto:riley@example.com");
  const lifetime = payload.exp! - Date.now() / 1000;
  expect(lifetime).toBeGreaterThan(0);
  expect(lifetime).toBeLessThanOrEqual(24 * 3600);
});

test("VAPID_SUBJECT replaces the owner's email as the contact, and the service's status is passed on", async () => {
  const { db } = openDb(":memory:");
  const keys = await vapidKeys(db);
  const device = await subscribe("https://web.push.apple.com/QGk");
  let sent = "";
  const request = (async (_url: string, init: RequestInit) => {
    sent = (init.headers as Record<string, string>).Authorization!;
    return new Response("gone", { status: 410 });
  }) as unknown as typeof fetch;
  const push = webPush(keys, "https://pets.example.com", request);
  expect(await push.send(device.target, { title: "t", body: "b", url: "/" }, "riley@example.com")).toBe(410);
  const claims = JSON.parse(Buffer.from(sent.split(".")[1]!, "base64url").toString()) as { sub: string };
  expect(claims.sub).toBe("https://pets.example.com");

  const unreachable = (() => Promise.reject(new Error("connect ECONNREFUSED"))) as unknown as typeof fetch;
  const failed = webPush(keys, "", unreachable).send(device.target, { title: "t", body: "b", url: "/" }, "a@b.c");
  await expect(failed).rejects.toThrow("ECONNREFUSED");
});
