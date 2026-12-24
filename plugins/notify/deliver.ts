// The requests a notification becomes, one per service. Each answers how it ended and never throws for the network or
// the service, and no answer or error carries a key, an endpoint or a webhook's address.

import { createHmac } from "node:crypto";
import type { DeliveryOutcome, NotifyEvent, Priority, SubscriptionInput } from "./contract.ts";
import { encryptPayload, MAX_PAYLOAD_BYTES, type VapidKeys, vapidAuthorization } from "./webpush.ts";

/** A notification as it goes out. */
export type Note = {
	readonly event: NotifyEvent;
	readonly title: string;
	readonly message: string;
	readonly priority: Priority;
	/** The session it is about, and where it opens: a path of this Pi, whole only where the Pi has a public address. */
	readonly session: string | undefined;
	readonly path: string;
	readonly url: string | undefined;
	readonly at: number;
};

/** How a request ended; `gone`: the device's subscription is over. `retry`: another try may do better. */
export type Sent = {
	readonly outcome: Exclude<DeliveryOutcome, "not-set-up">;
	readonly status?: number;
	readonly retry?: boolean;
	readonly gone?: boolean;
};

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type PushoverKeys = { readonly token: string; readonly user: string };

export const PUSHOVER_URL = "https://api.pushover.net/1/messages.json";

/** Who a push service may write to about this sender (VAPID's `sub`): the plugin's page, never a person. */
const SUBJECT = "https://rcarmo.github.io/pi-roam-plugins/plugins/notify/";

const TIMEOUT_MS = 10_000;
/** How long a push service keeps a notification for a device that is off. */
const PUSH_TTL_SECONDS = 24 * 60 * 60;

/** Pushover's limits, in characters. */
const PUSHOVER_TITLE = 250;
const PUSHOVER_MESSAGE = 1024;

/** ntfy's priorities: 3 is its own default, 4 rings longer. */
const NTFY_PRIORITY: Readonly<Record<Priority, string>> = { low: "2", normal: "3", high: "4" };

const PUSHOVER_PRIORITY: Readonly<Record<Priority, string>> = { low: "-1", normal: "0", high: "1" };

async function post(fetch: Fetch, url: string, init: RequestInit, signal: AbortSignal | undefined): Promise<Sent> {
	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	let response: Response;
	try {
		response = await fetch(url, {
			...init,
			method: "POST",
			// An answer that points elsewhere would send the notification where nobody chose, or policy forbids.
			redirect: "manual",
			signal: signal === undefined ? timeout : AbortSignal.any([timeout, signal]),
		});
	} catch {
		// The error may quote the address: only that it failed is kept.
		return { outcome: "unreachable", retry: true };
	}
	await response.body?.cancel().catch(() => {});
	const { status } = response;
	if (response.ok) return { outcome: "sent", status };
	return { outcome: "refused", status, retry: status === 408 || status === 429 || status >= 500 };
}

export function sendPushover(fetch: Fetch, keys: PushoverKeys, note: Note, signal?: AbortSignal): Promise<Sent> {
	const body = new URLSearchParams({
		token: keys.token,
		user: keys.user,
		title: note.title.slice(0, PUSHOVER_TITLE),
		message: note.message.slice(0, PUSHOVER_MESSAGE),
		priority: PUSHOVER_PRIORITY[note.priority],
		timestamp: String(Math.floor(note.at / 1000)),
	});
	if (note.url !== undefined) body.set("url", note.url);
	return post(fetch, PUSHOVER_URL, { body }, signal);
}

/** `text` as a header takes it: as it is in ASCII, else as an RFC 2047 word, which ntfy reads. */
function headerText(text: string): string {
	const line = text.replace(/\s+/g, " ").trim();
	return /^[ -~]*$/.test(line) ? line : `=?UTF-8?B?${Buffer.from(line).toString("base64")}?=`;
}

/** Posts to the topic at `url`, with its access token unless `token` is `undefined`. */
export function sendNtfy(
	fetch: Fetch,
	url: string,
	token: string | undefined,
	note: Note,
	signal?: AbortSignal,
): Promise<Sent> {
	const headers = {
		"Content-Type": "text/plain; charset=utf-8",
		Title: headerText(note.title),
		Priority: NTFY_PRIORITY[note.priority],
		...(note.url === undefined ? {} : { Click: note.url }),
		...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
	};
	return post(fetch, url, { headers, body: note.message }, signal);
}

/** The JSON a webhook gets. `text` is what Slack-compatible receivers show. */
export function webhookBody(note: Note): string {
	return JSON.stringify({
		event: note.event,
		title: note.title,
		message: note.message,
		priority: note.priority,
		...(note.session === undefined ? {} : { session: note.session }),
		...(note.url === undefined ? {} : { url: note.url }),
		sentAt: new Date(note.at).toISOString(),
		text: `${note.title}: ${note.message}${note.url === undefined ? "" : `\n${note.url}`}`,
	});
}

/** The header that proves a webhook's body is this channel's: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`. */
export const SIGNATURE_HEADER = "X-Notify-Signature";

export function signature(secret: string, body: string, now: number): string {
	const at = Math.floor(now / 1000);
	return `t=${at},v1=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;
}

/** Posts to the webhook at `url`, signed unless `secret` is `undefined`. */
export function sendWebhook(
	fetch: Fetch,
	url: string,
	secret: string | undefined,
	note: Note,
	signal?: AbortSignal,
): Promise<Sent> {
	const body = webhookBody(note);
	const headers = {
		"Content-Type": "application/json",
		"User-Agent": "pi-roam-notify",
		...(secret === undefined ? {} : { [SIGNATURE_HEADER]: signature(secret, body, Date.now()) }),
	};
	return post(fetch, url, { headers, body }, signal);
}

export async function sendWebPush(
	fetch: Fetch,
	keys: VapidKeys,
	subscription: SubscriptionInput,
	note: Note,
	signal?: AbortSignal,
): Promise<Sent> {
	const { title, message, priority, path, session } = note;
	const payloadOf = (text: string) =>
		Buffer.from(
			JSON.stringify({ title, message: text, priority, path, ...(session === undefined ? {} : { tag: session }) }),
		);
	let payload = payloadOf(message);
	// A push service takes about 4 KB: a long message in a script of several bytes a letter is cut to fit.
	for (let length = message.length; payload.byteLength > MAX_PAYLOAD_BYTES && length > 0; ) {
		length = Math.floor(length * 0.8);
		payload = payloadOf(`${message.slice(0, length)}…`);
	}
	const sent = await post(
		fetch,
		subscription.endpoint,
		{
			headers: {
				Authorization: vapidAuthorization(subscription.endpoint, keys, SUBJECT, Date.now()),
				"Content-Encoding": "aes128gcm",
				"Content-Type": "application/octet-stream",
				TTL: String(PUSH_TTL_SECONDS),
				Urgency: priority,
			},
			body: new Uint8Array(encryptPayload(payload, subscription)),
		},
		signal,
	);
	return sent.status === 404 || sent.status === 410 ? { ...sent, gone: true } : sent;
}
