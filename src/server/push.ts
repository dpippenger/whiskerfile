import { SignJWT } from "jose";
import type { PushMessage } from "../shared/reminders";
import type { Db } from "./db";
import { pushKeys } from "./db/schema";

// Web Push without a library: the message is encrypted for one browser
// (RFC 8291, "aes128gcm") and posted to that browser's push service with a
// VAPID token (RFC 8292). Every request is outbound.

/** A browser's push subscription: where to post, and the two keys that encrypt for it. */
export type PushTarget = { endpoint: string; p256dh: string; auth: string };

/**
 * Sends one message to one device and resolves to the push service's HTTP
 * status; rejects when the service cannot be reached. `ownerEmail` is the
 * contact the service is given unless VAPID_SUBJECT names another.
 */
export type SendPush = (device: PushTarget, message: PushMessage, ownerEmail: string) => Promise<number>;

/** What routes and the daily job need: the key browsers subscribe with, and the sender. */
export type Push = { publicKey: string; send: SendPush };

type VapidKeys = { publicKey: string; privateKey: CryptoKey };

const P256 = { name: "ECDSA", namedCurve: "P-256" } as const;
const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;
/** Bytes in a buffer of their own, which is what Web Crypto takes. */
export type Bytes = Uint8Array<ArrayBuffer>;
const base64url = (data: ArrayBuffer) => Buffer.from(data).toString("base64url");
const bytes = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));
const utf8 = (text: string) => new TextEncoder().encode(text);

/** The server's signing key pair, created and stored the first time it is asked for. */
export async function vapidKeys(db: Db): Promise<VapidKeys> {
  let row = db.select().from(pushKeys).get();
  if (!row) {
    const pair = await crypto.subtle.generateKey(P256, true, ["sign", "verify"]);
    row = db
      .insert(pushKeys)
      .values({
        id: 1,
        publicKey: base64url(await crypto.subtle.exportKey("raw", pair.publicKey)),
        privateKey: JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)),
      })
      .returning()
      .get();
  }
  const jwk = JSON.parse(row.privateKey) as JsonWebKey;
  return { publicKey: row.publicKey, privateKey: await crypto.subtle.importKey("jwk", jwk, P256, false, ["sign"]) };
}

async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/** How long a push service is given to answer. */
export const PUSH_TIMEOUT_SECONDS = 10;

// One record holds the whole message: larger than any message a push service takes.
const RECORD_SIZE = 4096;

/**
 * Encrypts a message so that only the subscribed browser can read it: the
 * body of a push request with `Content-Encoding: aes128gcm`. A fresh key pair
 * and salt are made for every message; `fixed` pins them for the RFC's example.
 */
export async function encryptPush(
  device: PushTarget,
  plaintext: Bytes,
  fixed?: { keys: CryptoKeyPair; salt: Bytes },
): Promise<Bytes> {
  const devicePublic = bytes(device.p256dh);
  const local = fixed?.keys ?? (await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]));
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const localPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: await crypto.subtle.importKey("raw", devicePublic, ECDH, false, []) },
      local.privateKey,
      256,
    ),
  );

  const info = Buffer.concat([utf8("WebPush: info\0"), devicePublic, localPublic]);
  const secret = await hkdf(bytes(device.auth), shared, info, 32);
  const key = await hkdf(salt, secret, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, secret, utf8("Content-Encoding: nonce\0"), 12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]),
    // 0x02 ends the last (here the only) record.
    Buffer.concat([plaintext, Uint8Array.of(2)]),
  );

  const header = Buffer.alloc(21);
  header.set(salt);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(localPublic.length, 20);
  return new Uint8Array(Buffer.concat([header, localPublic, new Uint8Array(ciphertext)]));
}

/** The real sender. `request` is `fetch`, replaced in tests so that none reaches a push service. */
export function webPush(keys: VapidKeys, subject: string, request: typeof fetch = fetch): Push {
  const send: SendPush = async (device, message, ownerEmail) => {
    const token = await new SignJWT()
      .setProtectedHeader({ typ: "JWT", alg: "ES256" })
      .setAudience(new URL(device.endpoint).origin)
      .setSubject(subject || `mailto:${ownerEmail}`)
      .setExpirationTime("12h")
      .sign(keys.privateKey);
    const res = await request(device.endpoint, {
      method: "POST",
      headers: {
        Authorization: `vapid t=${token}, k=${keys.publicKey}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        // A reminder a day late is not worth showing.
        TTL: "86400",
      },
      body: await encryptPush(device, utf8(JSON.stringify(message))),
      redirect: "error",
      signal: AbortSignal.timeout(PUSH_TIMEOUT_SECONDS * 1000),
    });
    await res.body?.cancel();
    return res.status;
  };
  return { publicKey: keys.publicKey, send };
}
