// Files over the link in pieces, on the page: an `.eml` picked goes up, an attachment comes down.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { Access } from "@earendil-works/pi-roam/v1/web";
import { type MailboxKind, PART_BYTES } from "./contract.ts";
import { base64 } from "./safe-html.ts";

/** A mailbox as a tick gives it on the page. */
export type Mailbox<T extends "read" | "write" | "approve" | "edit"> = Access<typeof MailboxKind.contract, T>;

/** Adds `file` to the mailbox; answers whether it was there already. */
export async function importFile(write: Mailbox<"write">, file: File, context: Context): Promise<boolean> {
	const upload = crypto.randomUUID();
	for (let at = 0; ; at += PART_BYTES) {
		const last = at + PART_BYTES >= file.size;
		const part = new Uint8Array(await file.slice(at, at + PART_BYTES).arrayBuffer());
		const kept = await write.importPart({ upload, base64: base64(part), last }, context);
		if (kept !== null || last) return kept?.known ?? false;
	}
}

/** Attachment `index` of message `mail` (none: the whole original), in the pieces it came in. */
export async function readBytes(
	read: Mailbox<"read">,
	{ mail, index }: { readonly mail: string; readonly index?: number },
	context: Context,
): Promise<Uint8Array<ArrayBuffer>[]> {
	const parts: Uint8Array<ArrayBuffer>[] = [];
	for (let at = 0, size = 1; at < size; at += PART_BYTES) {
		const part = await read.readFile({ mail, offset: at, ...(index === undefined ? {} : { index }) }, context);
		size = part.size;
		parts.push(Uint8Array.from(atob(part.base64), (char) => char.charCodeAt(0)));
	}
	return parts;
}

/**
 * Saves `parts` as file `name`. They are handed to the browser as plain bytes to download, never opened: a stranger's
 * HTML must not run on this page's origin.
 */
export function saveBytes(parts: Uint8Array<ArrayBuffer>[], name: string): void {
	const url = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.click();
	// After the browser took the address for its download.
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
