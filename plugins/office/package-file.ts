// An Office file as its package of parts (Open Packaging Conventions): a ZIP whose parts name each other by
// relationships. Sizes are bounded before anything is unpacked, so a small file can't fill the memory.

import { unzipSync } from "fflate";
import { DocumentFailure } from "./failure.ts";
import type { Format } from "./formats.ts";
import { childOf, childrenOf, type Element, parseXml, textOf, xmlBudget } from "./xml.ts";

/** The largest part unpacked, and how many parts a file may hold. What the parsed ones hold has a budget of its own. */
const PART_MAX = 96 * 1024 * 1024;
const PARTS_MAX = 20_000;

/** A relationship of a part: what kind it is (its type's last segment), and its target: a part, or an address outside. */
export type Relation = { readonly type: string; readonly target: string; readonly external: boolean };

/** A picture in the file: its part, and its type when a page can draw it. */
export type Picture = { readonly part: string; readonly type?: string };

/** What a document says of itself. */
export type Properties = {
	readonly title?: string;
	readonly author?: string;
	readonly created?: string;
	readonly modified?: string;
};

/** An open package. */
export type PackageFile = {
	/** Its main part (`word/document.xml`), and the format that says. */
	readonly main: string;
	readonly format: Format;
	readonly has: (part: string) => boolean;
	/** How many bytes `part` unpacks to, 0 when there is none. */
	readonly size: (part: string) => number;
	readonly bytes: (part: string) => Uint8Array | undefined;
	readonly text: (part: string) => string | undefined;
	/** Part `part` parsed, `undefined` when there is none; parsed once. */
	readonly xml: (part: string) => Element | undefined;
	/** The relationships of `part`, by id; none for a part without any. */
	readonly relations: (part: string) => ReadonlyMap<string, Relation>;
	/** The first part `part` relates to by a relationship of kind `type`. */
	readonly related: (part: string, type: string) => string | undefined;
	readonly properties: () => Properties;
};

/** Opens the Office file `bytes`; refuses what isn't one with the reason. */
export function openPackage(bytes: Uint8Array): PackageFile {
	if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0]))
		// Both an encrypted file and a pre-2007 one are OLE containers; an encrypted one names its stream in UTF-16.
		throw holdsName(bytes, "EncryptedPackage")
			? new DocumentFailure("protected", "the document is protected by a password")
			: new DocumentFailure(
					"legacy",
					"the document is in an old binary format (.doc, .xls, .ppt): save it as .docx, .xlsx or .pptx first",
				);
	if (!startsWith(bytes, [0x50, 0x4b]))
		throw new DocumentFailure("unsupported", "the file is no DOCX, XLSX, PPTX, ODS or PDF document");

	// Part names are compared without case, and some writers start them with a slash or use backslashes.
	// A name may stand twice (some writers do that); the last entry counts, and only that one is ever unpacked.
	const names = new Map<string, { readonly entry: string; readonly at: number; readonly size: number }>();
	unpacked(bytes, (entry, size, at) => {
		if (at >= PARTS_MAX) throw new DocumentFailure("too-large", "the document has too many parts");
		names.set(partKey(entry), { entry, at, size });
		return false;
	});
	const budget = xmlBudget();
	const parsed = new Map<string, Element | undefined>();

	const read = (part: string): Uint8Array | undefined => {
		const found = names.get(partKey(part));
		if (found === undefined) return undefined;
		if (found.size > PART_MAX)
			throw new DocumentFailure("too-large", `the document is too large: ${part} unpacks to ${found.size} bytes`);
		return unpacked(bytes, (_entry, _size, at) => at === found.at)[found.entry];
	};
	const size = (part: string) => names.get(partKey(part))?.size ?? 0;
	const text = (part: string) => {
		const content = read(part);
		return content === undefined ? undefined : decoded(content);
	};
	const xml = (part: string) => {
		const key = partKey(part);
		if (!parsed.has(key)) {
			const content = text(part);
			parsed.set(key, content === undefined ? undefined : parseXml(content, budget));
		}
		return parsed.get(key);
	};
	const relations = (part: string): ReadonlyMap<string, Relation> => {
		const slash = part.lastIndexOf("/") + 1;
		const folder = part.slice(0, slash);
		const found = new Map<string, Relation>();
		for (const element of childrenOf(xml(`${folder}_rels/${part.slice(slash)}.rels`), "Relationship")) {
			const { Id: id, Type: type = "", Target: target, TargetMode: mode } = element.attributes;
			if (id === undefined || target === undefined) continue;
			const external = mode === "External";
			found.set(id, {
				type: type.slice(type.lastIndexOf("/") + 1),
				target: external ? target : resolved(folder, target),
				external,
			});
		}
		return found;
	};
	const related = (part: string, type: string) => {
		for (const relation of relations(part).values())
			if (relation.type === type && !relation.external) return relation.target;
		return undefined;
	};

	const mimetype = names.has("mimetype") ? text("mimetype")?.trim() : undefined;
	if (mimetype?.startsWith(OPEN_DOCUMENT)) {
		if (!/^spreadsheet(?:-template)?$/.test(mimetype.slice(OPEN_DOCUMENT.length)))
			throw new DocumentFailure("unsupported", "of the OpenDocument files, only spreadsheets (.ods) can be read");
		if (text("META-INF/manifest.xml")?.includes("encryption-data"))
			throw new DocumentFailure("protected", "the document is protected by a password");
		const meta = () => childOf(xml("meta.xml"), "meta");
		return {
			main: "content.xml",
			format: "ods",
			has: (part) => names.has(partKey(part)),
			size,
			bytes: read,
			text,
			xml,
			relations: () => new Map(),
			related: () => undefined,
			properties: () => propertiesIn(meta(), OPEN_PROPERTIES),
		};
	}

	const main = related("", "officeDocument");
	const format = main === undefined ? undefined : FORMATS.get(xml(main)?.name ?? "");
	if (main === undefined || format === undefined)
		throw new DocumentFailure("unsupported", "the file is no DOCX, XLSX or PPTX document");
	return {
		main,
		format,
		has: (part) => names.has(partKey(part)),
		size,
		bytes: read,
		text,
		xml,
		relations,
		related,
		properties: () => propertiesIn(xml(related("", "core-properties") ?? "docProps/core.xml"), PROPERTIES),
	};
}

/** The formats by the root element of their main part. */
const FORMATS: ReadonlyMap<string, Format> = new Map([
	["document", "docx"],
	["workbook", "xlsx"],
	["presentation", "pptx"],
]);

/** Relationship `id` of `relations` as a picture in the file. */
export function pictureOf(relations: ReadonlyMap<string, Relation>, id: string | undefined): Picture | undefined {
	const relation = id === undefined ? undefined : relations.get(id);
	if (relation === undefined || relation.external) return undefined;
	const type = PICTURES.get(relation.target.slice(relation.target.lastIndexOf(".") + 1).toLowerCase());
	return { part: relation.target, ...(type === undefined ? {} : { type }) };
}

/** The picture formats a page draws, by extension: not Windows metafiles (EMF, WMF) or TIFF. */
const PICTURES: ReadonlyMap<string, string> = new Map([
	["png", "image/png"],
	["jpg", "image/jpeg"],
	["jpeg", "image/jpeg"],
	["gif", "image/gif"],
	["webp", "image/webp"],
	["bmp", "image/bmp"],
	["svg", "image/svg+xml"],
]);

/** Link `address` when it is a web or mail address: anything else (a file, a script) is no link here. */
export function safeLink(address: string | undefined): string | undefined {
	return address !== undefined && /^(?:https?:\/\/|mailto:)/i.test(address) ? address : undefined;
}

/** `properties`' texts, those left empty left out. */
function propertiesIn(properties: Element | undefined, names: ReadonlyMap<string, keyof Properties>): Properties {
	const found: { -readonly [Key in keyof Properties]: Properties[Key] } = {};
	for (const element of childrenOf(properties)) {
		const key = names.get(element.name);
		const text = textOf(element).trim();
		if (key !== undefined && text !== "") found[key] = text;
	}
	return found;
}

const PROPERTIES: ReadonlyMap<string, keyof Properties> = new Map([
	["title", "title"],
	["creator", "author"],
	["created", "created"],
	["modified", "modified"],
]);

/** What an OpenDocument file's MIME type starts with, and its own names of the properties. */
const OPEN_DOCUMENT = "application/vnd.oasis.opendocument.";
const OPEN_PROPERTIES: ReadonlyMap<string, keyof Properties> = new Map([
	["title", "title"],
	["initial-creator", "author"],
	["creation-date", "created"],
	["date", "modified"],
]);

/** The ZIP entries of `bytes` that `wanted` takes by name, size and place, unpacked; a ZIP that can't be read is damaged. */
function unpacked(
	bytes: Uint8Array,
	wanted: (entry: string, size: number, at: number) => boolean,
): Record<string, Uint8Array> {
	let at = 0;
	try {
		return unzipSync(bytes, { filter: ({ name, originalSize }) => wanted(name, originalSize, at++) });
	} catch (error) {
		if (error instanceof DocumentFailure) throw error;
		throw new DocumentFailure("damaged", "the document is damaged: its ZIP container can't be read");
	}
}

/** Entry or part `name` as parts are compared. */
function partKey(name: string): string {
	return name.replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();
}

/** `target` as a part's full name, relative to `folder` unless it starts with a slash. */
function resolved(folder: string, target: string): string {
	const path: string[] = [];
	for (const step of (target.startsWith("/") ? target : folder + target).split("/")) {
		if (step === "..") path.pop();
		else if (step !== "" && step !== ".") path.push(step);
	}
	return path.join("/");
}

/** XML part `bytes` as text: UTF-8, or UTF-16 by its byte order mark. */
function decoded(bytes: Uint8Array): string {
	const encoding = startsWith(bytes, [0xff, 0xfe])
		? "utf-16le"
		: startsWith(bytes, [0xfe, 0xff])
			? "utf-16be"
			: "utf-8";
	return new TextDecoder(encoding).decode(bytes);
}

function startsWith(bytes: Uint8Array, start: readonly number[]): boolean {
	return start.every((byte, at) => bytes[at] === byte);
}

/** Whether OLE container `bytes` names a stream `name` (UTF-16LE). */
function holdsName(bytes: Uint8Array, name: string): boolean {
	const wanted = [...name].flatMap((char) => [char.charCodeAt(0), 0]);
	for (let at = 0; at + wanted.length <= bytes.length; at++)
		if (bytes[at] === wanted[0] && wanted.every((byte, index) => bytes[at + index] === byte)) return true;
	return false;
}
