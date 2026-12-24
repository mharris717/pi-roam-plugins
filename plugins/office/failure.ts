// Why a document can't be read, as a reason both the page (its own words, by `code`) and the agent (`message`) use.

/** What stops a read: the file is too large, damaged, password-protected, in an old binary format, or not one at all. */
export type FailureCode = "too-large" | "damaged" | "protected" | "legacy" | "unsupported";

/** A document that can't be read, with the reason's `code`. */
export class DocumentFailure extends Error {
	readonly code: FailureCode;
	constructor(code: FailureCode, message: string) {
		super(message);
		this.name = "DocumentFailure";
		this.code = code;
	}
}

/** `error` as a `DocumentFailure`: itself, or a damaged document for whatever a parser threw. */
export function failureOf(error: unknown): DocumentFailure {
	if (error instanceof DocumentFailure) return error;
	return new DocumentFailure(
		"damaged",
		`the document is damaged: ${error instanceof Error ? error.message.trim() : String(error)}`,
	);
}
