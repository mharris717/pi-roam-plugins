// A raw message (RFC 5322) read: its envelope, its text and its attachments. Everything in it was written by whoever
// sent it, so names are cleaned for use as file names and nothing is ever run, loaded or followed. The server and the
// page both read messages with it.

import { invalid } from "@earendil-works/pi-roam/v1";
import PostalMime, { type Address } from "postal-mime";
import type { MailAddress } from "./contract.ts";
import { htmlToText } from "./html-text.ts";
import { messages } from "./messages.ts";

/** An attachment with its bytes; `cid`: the name the message's own HTML shows it by (`""`: none). */
export type ParsedFile = {
	readonly name: string;
	readonly mimeType: string;
	readonly cid: string;
	readonly bytes: Uint8Array;
};

/** A message as parsed. */
export type ParsedMail = {
	readonly from: MailAddress;
	readonly to: MailAddress[];
	readonly cc: MailAddress[];
	readonly replyTo: MailAddress[];
	readonly subject: string;
	readonly messageId: string;
	readonly references: string;
	/** When its `Date` header says it was sent; `undefined` without a readable one. */
	readonly sentAt: number | undefined;
	readonly text: string;
	/** The HTML body as its sender wrote it (`""`: none): only `safe-html.ts` makes it fit to show. */
	readonly html: string;
	readonly files: ParsedFile[];
};

/** One line of a header: control characters dropped, at most `max` characters. */
export function oneLine(text: string | undefined, max: number): string {
	return (
		(text ?? "")
			// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
			.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
			// Direction overrides can make `gpj.exe` read as `exe.jpg`.
			.replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
			.trim()
			.slice(0, max)
	);
}

/** An attachment's name as a plain file name: no folder, no control character, never empty. */
export function fileName(name: string | undefined, index: number): string {
	const base = oneLine(name, 1_000)
		.split(/[\\/]/)
		.at(-1)!
		.replace(/[<>:"|?*]/g, "_")
		.replace(/^\.+/, "")
		.trim();
	if (base === "") return `attachment-${index + 1}`;
	if (base.length <= 150) return base;
	const dot = base.lastIndexOf(".");
	const extension = dot > 0 && base.length - dot <= 12 ? base.slice(dot) : "";
	return base.slice(0, 150 - extension.length) + extension;
}

/** A body without the control characters a page can't show. */
function readable(text: string): string {
	return (
		text
			.replace(/\r\n?/g, "\n")
			// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
			.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
			.trim()
	);
}

/** Header addresses, groups flattened. */
function addresses(list: readonly Address[] | undefined): MailAddress[] {
	return (list ?? [])
		.flatMap((one) => (one.group === undefined ? [one] : one.group))
		.filter((one) => (one.address ?? "") !== "")
		.slice(0, 200)
		.map((one) => ({ name: oneLine(one.name, 200), address: oneLine(one.address, 320) }));
}

/** The sender and the subject in the header `raw`, as lists show them. */
export async function parseHead(raw: Uint8Array): Promise<Pick<ParsedMail, "from" | "subject">> {
	const { from, subject } = await PostalMime.parse(raw);
	return {
		from: addresses(from === undefined ? [] : [from])[0] ?? { name: "", address: "" },
		subject: oneLine(subject, 500),
	};
}

/** The parsed message of `raw`; refused when it has no header a message has. */
export async function parseMail(raw: Uint8Array): Promise<ParsedMail> {
	const email = await PostalMime.parse(raw, { attachmentEncoding: "arraybuffer" }).catch(() => undefined);
	if (
		email === undefined ||
		!email.headers.some(({ key }) => ["from", "subject", "date", "message-id", "received"].includes(key))
	) {
		throw invalid("args", "mail: the file is not an email message", { message: messages.message("notMail") });
	}
	const plain = readable(email.text ?? "");
	const sent = email.date === undefined ? Number.NaN : Date.parse(email.date);
	return {
		from: addresses(email.from === undefined ? [] : [email.from])[0] ?? { name: "", address: "" },
		to: addresses(email.to),
		cc: addresses(email.cc),
		replyTo: addresses(email.replyTo),
		subject: oneLine(email.subject, 500),
		messageId: oneLine(email.messageId, 998),
		references: oneLine(email.references, 4_000),
		sentAt: Number.isFinite(sent) && sent > 0 ? sent : undefined,
		text: plain !== "" ? plain : readable(htmlToText(email.html ?? "")),
		html: email.html ?? "",
		files: email.attachments.map((file, index) => ({
			name: fileName(file.filename ?? undefined, index),
			mimeType: oneLine(file.mimeType, 200) || "application/octet-stream",
			cid: (file.contentId ?? "").trim().replace(/^<|>$/g, ""),
			bytes:
				typeof file.content === "string" ? new TextEncoder().encode(file.content) : new Uint8Array(file.content),
		})),
	};
}
