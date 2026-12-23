// The document formats the plugin reads, by a file name's extension. Macro-enabled files and templates have the same
// parts as plain ones; a macro is never read or run.

/** A format: Word, Excel, PowerPoint, an OpenDocument spreadsheet, a table as text (CSV, TSV), or PDF. */
export type Format = "docx" | "xlsx" | "pptx" | "ods" | "csv" | "pdf";

const OOXML = "application/vnd.openxmlformats-officedocument";

/** The extensions read, with their format and MIME type (`pi.files` knows PDF's already). */
export const OFFICE_TYPES: readonly { readonly extension: string; readonly format: Format; readonly type: string }[] = [
	{ extension: "docx", format: "docx", type: `${OOXML}.wordprocessingml.document` },
	{ extension: "docm", format: "docx", type: "application/vnd.ms-word.document.macroEnabled.12" },
	{ extension: "dotx", format: "docx", type: `${OOXML}.wordprocessingml.template` },
	{ extension: "dotm", format: "docx", type: "application/vnd.ms-word.template.macroEnabled.12" },
	{ extension: "xlsx", format: "xlsx", type: `${OOXML}.spreadsheetml.sheet` },
	{ extension: "xlsm", format: "xlsx", type: "application/vnd.ms-excel.sheet.macroEnabled.12" },
	{ extension: "xltx", format: "xlsx", type: `${OOXML}.spreadsheetml.template` },
	{ extension: "xltm", format: "xlsx", type: "application/vnd.ms-excel.template.macroEnabled.12" },
	{ extension: "pptx", format: "pptx", type: `${OOXML}.presentationml.presentation` },
	{ extension: "pptm", format: "pptx", type: "application/vnd.ms-powerpoint.presentation.macroEnabled.12" },
	{ extension: "ppsx", format: "pptx", type: `${OOXML}.presentationml.slideshow` },
	{ extension: "ppsm", format: "pptx", type: "application/vnd.ms-powerpoint.slideshow.macroEnabled.12" },
	{ extension: "potx", format: "pptx", type: `${OOXML}.presentationml.template` },
	{ extension: "potm", format: "pptx", type: "application/vnd.ms-powerpoint.template.macroEnabled.12" },
	{ extension: "ods", format: "ods", type: "application/vnd.oasis.opendocument.spreadsheet" },
	{ extension: "ots", format: "ods", type: "application/vnd.oasis.opendocument.spreadsheet-template" },
	{ extension: "csv", format: "csv", type: "text/csv" },
	{ extension: "tsv", format: "csv", type: "text/tab-separated-values" },
	{ extension: "tab", format: "csv", type: "text/tab-separated-values" },
];

/** The types the plugin adds to the files' own, which know CSV: a second of one name is refused. */
export const ADDED_TYPES = OFFICE_TYPES.flatMap(({ extension, type }) =>
	extension === "csv" ? [] : [{ extension, type }],
);

/** The extensions of `formats`. */
export function extensionsOf(...formats: readonly Format[]): readonly string[] {
	return OFFICE_TYPES.flatMap((known) => (formats.includes(known.format) ? [known.extension] : []));
}

/** The largest file read, in bytes. */
export const FILE_MAX = 64 * 1024 * 1024;
