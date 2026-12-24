// Handing an approved message to an SMTP server, an HTTP API or Microsoft 365, once. Every end is one of three: sent, not sent (the
// server refused it, or was never given it), or unknown (the connection ended after the message was handed over, so it
// may have been delivered). Only the caller, on a person's word, tries again.

import { createTransport } from "nodemailer";
import type { MailAddress, OutboundSettings } from "./contract.ts";
import { GraphRefusal, graph, type TokenOf } from "./m365.ts";

/** A message ready to go. */
export type Outgoing = {
	/** The same for every try at one draft revision: an API that honours it never sends twice. */
	readonly key: string;
	readonly from: MailAddress;
	readonly to: readonly string[];
	readonly cc: readonly string[];
	readonly bcc: readonly string[];
	readonly subject: string;
	readonly text: string;
	/** The message it answers: its `Message-ID` and the thread before it; `undefined` for a new one. */
	readonly answers: { readonly messageId: string; readonly references: string } | undefined;
};

/** How a send ended (see the file's head); `detail`: why, or the recipients refused although it was sent. */
export type SendResult = { readonly state: "sent" | "failed" | "unknown"; readonly detail: string };

const CONNECT_MS = 20_000;
const IDLE_MS = 60_000;

/** What went wrong, in one line. */
export function reasonOf(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error);
	return text.replace(/\s+/g, " ").trim().slice(0, 400) || "unknown error";
}

/** Sends `mail` through `settings`. Never throws. */
export function deliver(
	settings: Exclude<OutboundSettings, { kind: "m365" }>,
	secret: string,
	mail: Outgoing,
): Promise<SendResult> {
	return settings.kind === "smtp" ? viaSmtp(settings, secret, mail) : viaApi(settings.url, secret, mail);
}

/** The SMTP client for `settings`: one connection a message, no file or address read into it. */
function smtpClient(settings: Extract<OutboundSettings, { kind: "smtp" }>, password: string) {
	return createTransport({
		host: settings.host,
		port: settings.port,
		secure: settings.security === "tls",
		requireTLS: settings.security === "starttls",
		ignoreTLS: settings.security === "none",
		...(settings.user === "" ? {} : { auth: { user: settings.user, pass: password } }),
		connectionTimeout: CONNECT_MS,
		greetingTimeout: CONNECT_MS,
		socketTimeout: IDLE_MS,
		disableFileAccess: true,
		disableUrlAccess: true,
	});
}

/** Connects and signs in, sending nothing. */
export async function testSmtp(settings: Extract<OutboundSettings, { kind: "smtp" }>, password: string): Promise<void> {
	const client = smtpClient(settings, password);
	try {
		await client.verify();
	} finally {
		client.close();
	}
}

/** The headers naming the message answered and its thread. */
function threading(mail: Outgoing): { readonly inReplyTo: string; readonly references: string } | undefined {
	if (mail.answers === undefined || mail.answers.messageId === "") return undefined;
	const { messageId, references } = mail.answers;
	return { inReplyTo: messageId, references: `${references} ${messageId}`.trim() };
}

/** `mail` as nodemailer takes it. */
function composed(mail: Outgoing) {
	return {
		from: mail.from,
		to: [...mail.to],
		cc: [...mail.cc],
		bcc: [...mail.bcc],
		subject: mail.subject,
		text: mail.text,
		// The same for a send again, so a receiver that got the first can tell.
		messageId: `<${mail.key}@${mail.from.address.split("@").at(-1)}>`,
		...threading(mail),
	};
}

/** `mail` as a message's bytes, its blind copies named: for a Drafts folder, or a service that takes them out. */
export async function rawOf(mail: Outgoing): Promise<Buffer> {
	const client = createTransport({
		streamTransport: true,
		buffer: true,
		newline: "windows",
		disableFileAccess: true,
		disableUrlAccess: true,
	});
	client.use("stream", (outgoing, done) => {
		outgoing.message.keepBcc = true;
		done();
	});
	return (await client.sendMail(composed(mail))).message as Buffer;
}

/** Sends `mail` through the Microsoft 365 account that `token` opens. Never throws. */
export async function viaM365(token: TokenOf, mail: Outgoing): Promise<SendResult> {
	let asked = false;
	try {
		const mime = await rawOf(mail);
		await token(false);
		asked = true;
		await graph(token, "/me/sendMail", { method: "POST", mime });
		return { state: "sent", detail: "" };
	} catch (error) {
		// As with any API: a 4xx says it was not taken, no answer or a 5xx leaves it open.
		const refused = error instanceof GraphRefusal && error.status < 500;
		return { state: !asked || refused || !reached(error) ? "failed" : "unknown", detail: reasonOf(error) };
	}
}

async function viaSmtp(
	settings: Extract<OutboundSettings, { kind: "smtp" }>,
	password: string,
	mail: Outgoing,
): Promise<SendResult> {
	const client = smtpClient(settings, password);
	// Whether the message itself was opened for the server: before that nothing can have been delivered.
	let handedOver = false;
	client.use("stream", (outgoing, done) => {
		const { message } = outgoing;
		const open = message.createReadStream.bind(message);
		message.createReadStream = (...args: Parameters<typeof open>) => {
			handedOver = true;
			return open(...args);
		};
		done();
	});
	try {
		const info = await client.sendMail(composed(mail));
		const refused = info.rejected;
		return { state: "sent", detail: refused.length === 0 ? "" : `Refused for ${refused.join(", ")}` };
	} catch (error) {
		const answered = (error as { readonly responseCode?: number }).responseCode !== undefined;
		return { state: answered || !handedOver ? "failed" : "unknown", detail: reasonOf(error) };
	} finally {
		client.close();
	}
}

/** The failures of a request that never reached the server. */
const NEVER_REACHED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"]);

/** Whether a failed request may have reached its server. */
function reached(error: unknown): boolean {
	return !NEVER_REACHED.has((error as { readonly cause?: { readonly code?: string } }).cause?.code ?? "");
}

/** `address` as a header writes it. */
function written({ name, address }: MailAddress): string {
	return name === "" ? address : `"${name.replace(/["\\]/g, "\\$&")}" <${address}>`;
}

/** Posts `mail` as Resend's `POST /emails` takes it: other services offer the same form. */
async function viaApi(url: string, key: string, mail: Outgoing): Promise<SendResult> {
	const thread = threading(mail);
	let response: Response;
	try {
		response = await fetch(url, {
			method: "POST",
			redirect: "error",
			signal: AbortSignal.timeout(IDLE_MS),
			headers: {
				Authorization: `Bearer ${key}`,
				"Content-Type": "application/json",
				"Idempotency-Key": mail.key,
			},
			body: JSON.stringify({
				from: written(mail.from),
				to: mail.to,
				...(mail.cc.length === 0 ? {} : { cc: mail.cc }),
				...(mail.bcc.length === 0 ? {} : { bcc: mail.bcc }),
				subject: mail.subject,
				text: mail.text,
				...(thread === undefined
					? {}
					: { headers: { "In-Reply-To": thread.inReplyTo, References: thread.references } }),
			}),
		});
	} catch (error) {
		const cause = (error as { readonly cause?: { readonly code?: string } }).cause;
		return { state: reached(error) ? "unknown" : "failed", detail: cause?.code ?? reasonOf(error) };
	}
	if (response.ok) {
		await response.body?.cancel().catch(() => {});
		return { state: "sent", detail: "" };
	}
	const said = reasonOf((await response.text().catch(() => "")).slice(0, 2_000));
	// A 4xx says it was not taken; a 5xx may come from in front of a service that did take it.
	return { state: response.status < 500 ? "failed" : "unknown", detail: `HTTP ${response.status}: ${said}` };
}
