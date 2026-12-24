// A save as the page sends it: in one call, or in parts where the text is too long for one (`PART_MAX`).

import { type Context, invalid } from "@earendil-works/pi-roam/v1";
import { FILES_TEXT_MAX } from "@earendil-works/pi-roam/v1/files";
import { messages } from "./messages.ts";
import { PART_MAX, type Saved } from "./own.ts";

/** What a save sends: the file's whole text, and the version it replaces (none: a new file). */
export type Save = { readonly text: string; readonly base?: string };

/** The calls of `EditedFile` a save makes. */
type SaveCalls = {
	readonly part: (
		args: { readonly upload: string; readonly index: number; readonly text: string },
		context: Context,
	) => Promise<unknown>;
	readonly save: (args: Save & { readonly upload?: string }, context: Context) => Promise<Saved>;
};

/** Saves `sent` through `file`; refused before anything is sent where the file would be over the editor's limit. */
export async function sendSave(file: SaveCalls, sent: Save, context: Context): Promise<Saved> {
	const { text, ...base } = sent;
	if (new TextEncoder().encode(text).length > FILES_TEXT_MAX)
		throw invalid("args", "editor: the text is too large", { message: messages.message("tooLargeToSave") });
	const parts = partsOf(text);
	const last = parts.pop() ?? "";
	if (parts.length === 0) return file.save(sent, context);
	const upload = uploadId();
	for (const [index, part] of parts.entries()) await file.part({ upload, index, text: part }, context);
	return file.save({ ...base, text: last, upload }, context);
}

/** `text` cut into parts of at most `PART_MAX`, never inside a character (a surrogate pair). */
export function partsOf(text: string): string[] {
	const parts: string[] = [];
	for (let at = 0; at < text.length; ) {
		const end = at + PART_MAX;
		const cut = end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1)) ? end - 1 : end;
		parts.push(text.slice(at, cut));
		at = cut;
	}
	return parts;
}

/** A name for a save's parts. `randomUUID` is only there on https and localhost, and Pi Roam also runs on neither. */
function uploadId(): string {
	const hex = [...crypto.getRandomValues(new Uint8Array(16))]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
	return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
