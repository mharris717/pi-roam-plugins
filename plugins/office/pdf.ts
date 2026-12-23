// PDF documents: each page's text put back into lines and columns from where its pieces stand, and what the file says
// of itself. PDF.js reads it, in one file with its worker (`pdfjs-serverless`): no scripts run, nothing is fetched,
// nothing is drawn. Its version is the last whose code a plugin's build takes: later ones use `import.meta.url`.

import { resolvePDFJS } from "pdfjs-serverless";
import { DocumentFailure, failureOf } from "./failure.ts";
import type { Properties } from "./package-file.ts";

export type PdfForm = { readonly name: string; readonly value: string };

export type PdfFile = {
	readonly pages: number;
	/** The text of page `number`, from 1; empty for one that holds none (a scan). */
	readonly text: (number: number) => Promise<string>;
	readonly properties: () => Promise<Properties>;
	/** Its bookmarks, by level from 1. */
	readonly outline: () => Promise<{ readonly level: number; readonly text: string }[]>;
	/** The filled-in fields of its form. */
	readonly form: () => Promise<PdfForm[]>;
	readonly close: () => Promise<void>;
};

/** Opens PDF `bytes`; close it when done. */
export async function openPdf(bytes: Uint8Array): Promise<PdfFile> {
	const { getDocument, VerbosityLevel } = await resolvePDFJS();
	const task = getDocument({
		// PDF.js takes the buffer it is given for its own.
		data: bytes.slice(),
		useSystemFonts: true,
		disableFontFace: true,
		stopAtErrors: false,
		isEvalSupported: false,
		maxImageSize: 0,
		verbosity: VerbosityLevel.ERRORS,
	});
	let document: Awaited<typeof task.promise>;
	try {
		document = await task.promise;
	} catch (error) {
		await task.destroy();
		if (error instanceof Error && error.name === "PasswordException")
			throw new DocumentFailure("protected", "the document is protected by a password");
		throw failureOf(error);
	}
	return {
		pages: document.numPages,
		text: async (number) => {
			const page = await document.getPage(number);
			try {
				const { items } = (await page.getTextContent()) as { items: (Piece | { readonly type: string })[] };
				return linesOf(items.flatMap((item) => ("str" in item ? [item] : [])));
			} finally {
				page.cleanup();
			}
		},
		properties: async () => {
			const { info } = (await document.getMetadata()) as { info: Record<string, unknown> };
			const texts = { title: info.Title, author: info.Author };
			const dates = { created: info.CreationDate, modified: info.ModDate };
			const found: Record<string, string> = {};
			for (const [key, value] of Object.entries(texts))
				if (typeof value === "string" && value.trim() !== "") found[key] = value.trim();
			for (const [key, value] of Object.entries(dates)) {
				const date = typeof value === "string" ? isoDate(value) : undefined;
				if (date !== undefined) found[key] = date;
			}
			return found;
		},
		outline: async () => {
			const entries: { level: number; text: string }[] = [];
			type Node = { readonly title: string; readonly items: readonly Node[] };
			const add = (nodes: readonly Node[], level: number) => {
				for (const node of nodes) {
					entries.push({ level, text: node.title.trim() });
					add(node.items, level + 1);
				}
			};
			add(((await document.getOutline()) ?? []) as readonly Node[], 1);
			return entries;
		},
		form: async () => {
			const fields = (await document.getFieldObjects()) as Fields | null;
			return Object.entries(fields ?? {}).flatMap(([name, widgets]) => {
				const { type, value } = widgets.find((widget) => widget.type) ?? {};
				const filled = typeof value === "string" && value !== "" && type !== "button" && type !== "signature";
				return filled ? [{ name, value }] : [];
			});
		},
		close: () => task.destroy(),
	};
}

/** A form's fields as PDF.js gives them: each name's boxes in the pages. */
type Fields = Readonly<Record<string, readonly { readonly type?: string; readonly value?: unknown }[]>>;

/** A piece of text as PDF.js gives it: `transform` ends in its place, from the bottom left. */
type Piece = {
	readonly str: string;
	readonly transform: number[];
	readonly width: number;
};

/**
 * `pieces` as lines, in the order the file draws them: a new line where a piece stands lower or higher, an empty one
 * before a wide gap, a tab between pieces far apart on a line (a table's columns), a space between near ones.
 */
export function linesOf(pieces: readonly Piece[]): string {
	let text = "";
	let last: { readonly end: number; readonly y: number; readonly size: number } | undefined;
	for (const { str, transform, width } of pieces) {
		if (str === "") continue;
		const [a = 0, b = 0, , , x = 0, y = 0] = transform;
		const size = Math.hypot(a, b) || 1;
		if (last !== undefined) {
			const drop = Math.abs(last.y - y);
			const gap = x - last.end;
			const step = Math.max(size, last.size);
			if (drop > step * 0.6) text = `${text.trimEnd()}${drop > step * 2 ? "\n\n" : "\n"}`;
			else if (gap > step * 1.5) text = `${text.trimEnd()}\t`;
			else if (gap > step * 0.15 && !/\s$/.test(text) && !/^\s/.test(str)) text += " ";
		}
		text += /[\t\n]$/.test(text) ? str.trimStart() : str;
		// A lone space moves nothing a gap wouldn't.
		if (str.trim() !== "") last = { end: x + width, y, size };
	}
	// A bullet drawn by a symbol font has no character of its own.
	return text.trim().replace(/[\uE000-\uF8FF]/g, "•");
}

/** PDF date `value` ("D:20240131120000+01'00'") as ISO text. */
function isoDate(value: string): string | undefined {
	const match = /^(?:D:)?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:(Z)|([+-]\d\d)'?(\d\d)?)?/.exec(value);
	if (match === null) return undefined;
	const [, year, month = "01", day = "01", hour, minute = "00", second = "00", utc, offset, minutes = "00"] = match;
	const zone = utc ?? (offset === undefined ? "" : `${offset}:${minutes}`);
	return `${year}-${month}-${day}${hour === undefined ? "" : `T${hour}:${minute}:${second}${zone}`}`;
}
