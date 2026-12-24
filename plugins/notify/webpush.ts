// Web Push without a library: the message encryption of RFC 8291 (`aes128gcm`, RFC 8188) and the VAPID signature of
// RFC 8292, over `node:crypto`.

import {
	createCipheriv,
	createECDH,
	createHmac,
	createPrivateKey,
	generateKeyPairSync,
	randomBytes,
	sign,
} from "node:crypto";
import type { SubscriptionInput } from "./contract.ts";

/** A channel's VAPID key pair: the private JWK stays in Secrets, `publicKey` (base64url, uncompressed) goes to browsers. */
export type VapidKeys = { readonly publicKey: string; readonly privateKey: string };

const POINT_BYTES = 65;
const AUTH_BYTES = 16;
const RECORD_BYTES = 4096;
/** The most plaintext a push service must take, less than a record. */
export const MAX_PAYLOAD_BYTES = 3000;

/** A new VAPID key pair. */
export function newVapidKeys(): VapidKeys {
	const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
	const { x, y, d } = privateKey.export({ format: "jwk" }) as { x: string; y: string; d: string };
	const point = Buffer.concat([Buffer.from([4]), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]);
	return { publicKey: point.toString("base64url"), privateKey: d };
}

/** The `Authorization` header for a request to `endpoint`, signed with `keys` and good for `seconds`. */
export function vapidAuthorization(
	endpoint: string,
	keys: VapidKeys,
	subject: string,
	now: number,
	seconds = 12 * 60 * 60,
): string {
	const point = Buffer.from(keys.publicKey, "base64url");
	const key = createPrivateKey({
		format: "jwk",
		key: {
			kty: "EC",
			crv: "P-256",
			x: point.subarray(1, 33).toString("base64url"),
			y: point.subarray(33, 65).toString("base64url"),
			d: keys.privateKey,
		},
	});
	const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + seconds, sub: subject };
	const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part(claims)}`;
	const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
	return `vapid t=${unsigned}.${signature.toString("base64url")}, k=${keys.publicKey}`;
}

/** The first `length` bytes HKDF-SHA-256 makes (at most one hash, all this scheme takes). */
function hkdf(salt: Uint8Array, secret: Uint8Array, info: Uint8Array, length: number): Buffer {
	const extracted = createHmac("sha256", salt).update(secret).digest();
	return createHmac("sha256", extracted)
		.update(info)
		.update(Buffer.from([1]))
		.digest()
		.subarray(0, length);
}

/** What makes an encryption repeatable, for the RFC's own example: never given outside a test. */
export type FixedInputs = { readonly privateKey: Uint8Array; readonly salt: Uint8Array };

/** `payload` encrypted for `subscription` as one `aes128gcm` record, header included. */
export function encryptPayload(
	payload: Uint8Array,
	subscription: Pick<SubscriptionInput, "p256dh" | "auth">,
	fixed?: FixedInputs,
): Buffer {
	if (payload.byteLength > MAX_PAYLOAD_BYTES) throw new RangeError("notify: the push payload is too large");
	const theirs = Buffer.from(subscription.p256dh, "base64url");
	const auth = Buffer.from(subscription.auth, "base64url");
	const ecdh = createECDH("prime256v1");
	if (fixed === undefined) ecdh.generateKeys();
	else ecdh.setPrivateKey(fixed.privateKey);
	const ours = ecdh.getPublicKey();
	const salt = fixed?.salt ?? randomBytes(16);
	const info = Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]);
	const secret = hkdf(auth, ecdh.computeSecret(theirs), info, 32);
	const key = hkdf(salt, secret, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
	const nonce = hkdf(salt, secret, Buffer.from("Content-Encoding: nonce\0"), 12);
	const cipher = createCipheriv("aes-128-gcm", key, nonce);
	// 2 marks the last record; no padding follows.
	const body = Buffer.concat([cipher.update(payload), cipher.update(Buffer.from([2])), cipher.final()]);
	const size = Buffer.alloc(4);
	size.writeUInt32BE(RECORD_BYTES);
	return Buffer.concat([salt, size, Buffer.from([ours.length]), ours, body, cipher.getAuthTag()]);
}

/** The push services browsers use: a channel posts to these hosts and no other, whatever address a page hands over. */
const PUSH_HOSTS: readonly RegExp[] = [
	/^fcm\.googleapis\.com$/,
	// Google's other one, which Chrome Beta, Dev, Canary and plain Chromium use.
	/^jmt17\.google\.com$/,
	/^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
	/^(?:[a-z0-9-]+\.)*push\.apple\.com$/,
	/^(?:[a-z0-9-]+\.)*notify\.windows\.com$/,
];

/** Whether `endpoint` is an address at a browser's push service. */
export function isPushEndpoint(endpoint: string): boolean {
	if (!URL.canParse(endpoint)) return false;
	const url = new URL(endpoint);
	return (
		url.protocol === "https:" &&
		url.port === "" &&
		url.username === "" &&
		url.password === "" &&
		PUSH_HOSTS.some((host) => host.test(url.hostname))
	);
}

/** Whether `subscription` is one a push can be encrypted for: its endpoint a push service's, its key on the curve. */
export function isUsableSubscription(subscription: SubscriptionInput): boolean {
	if (!isPushEndpoint(subscription.endpoint)) return false;
	const point = Buffer.from(subscription.p256dh, "base64url");
	if (point.length !== POINT_BYTES || point[0] !== 4) return false;
	if (Buffer.from(subscription.auth, "base64url").length !== AUTH_BYTES) return false;
	try {
		const ecdh = createECDH("prime256v1");
		ecdh.generateKeys();
		ecdh.computeSecret(point);
		return true;
	} catch {
		return false;
	}
}
