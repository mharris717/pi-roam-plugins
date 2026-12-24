// The texts too long for one call (`PART_MAX`), kept on the server part by part until the save that writes them.

import { invalid } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";

/** How long the parts of a save wait for the next one: a page that closed halfway sends none. */
const WAIT_MS = 60_000;

/** How many saves of one file can be under way in parts; one more drops the oldest. */
const UPLOADS_MAX = 4;

type Upload = { readonly parts: string[]; expiry: ReturnType<typeof setTimeout> | undefined };

/** The saves of one file under way in parts, by the name the page gave each. */
export class Uploads {
	readonly #uploads = new Map<string, Upload>();

	/** Keeps part `index` of `upload`: parts come in order. */
	add(upload: string, index: number, text: string): void {
		const kept = this.#uploads.get(upload) ?? { parts: [], expiry: undefined };
		if (kept.parts.length !== index) throw this.#lost(upload);
		kept.parts.push(text);
		clearTimeout(kept.expiry);
		kept.expiry = setTimeout(() => this.#drop(upload), WAIT_MS);
		kept.expiry.unref?.();
		this.#uploads.set(upload, kept);
		for (const oldest of this.#uploads.keys()) {
			if (this.#uploads.size <= UPLOADS_MAX) break;
			this.#drop(oldest);
		}
	}

	/** The parts of `upload` as one text, let go of here. */
	take(upload: string): string {
		const kept = this.#uploads.get(upload);
		if (kept === undefined) throw this.#lost(upload);
		this.#drop(upload);
		return kept.parts.join("");
	}

	#lost(upload: string) {
		this.#drop(upload);
		return invalid("args", "editor: a part of the text is missing", { message: messages.message("partLost") });
	}

	#drop(upload: string): void {
		clearTimeout(this.#uploads.get(upload)?.expiry);
		this.#uploads.delete(upload);
	}
}
