// A file's text as the editor holds it, and back: CodeMirror's lines end in `\n`, so a file that ends every line in
// `\r\n` is edited without the `\r`s and saved with them, and a byte-order mark is kept aside. A file mixing line
// endings keeps each `\r` as a character, so whatever wasn't edited is saved as it was.

/** How a file's text is written: its line ending, and whether it starts with a byte-order mark. */
export type FileFormat = { readonly crlf: boolean; readonly bom: boolean };

const BOM = "\uFEFF";

/** `text` (a file's) as the editor holds it, and its format. */
export function parseFile(text: string): { readonly doc: string; readonly format: FileFormat } {
	const bom = text.startsWith(BOM);
	const body = bom ? text.slice(1) : text;
	const crlf = body.includes("\r\n") && !/(^|[^\r])\n/.test(body) && !/\r(?!\n)/.test(body);
	return { doc: crlf ? body.replaceAll("\r\n", "\n") : body, format: { crlf, bom } };
}

/** `doc` (the editor's) as the file's text in `format`. */
export function formatFile(doc: string, { crlf, bom }: FileFormat): string {
	return (bom ? BOM : "") + (crlf ? doc.replaceAll("\n", "\r\n") : doc);
}

/** One indent of `doc`: a tab where its first indented lines use tabs, else `size` spaces. */
export function indentOf(doc: string, size: number): string {
	return /^\t/m.test(doc.slice(0, 20_000)) ? "\t" : " ".repeat(size);
}

/** The smallest single change that makes `from` into `to`: what they share at both ends stays (a cursor there too). */
export function changeBetween(
	from: string,
	to: string,
): { readonly from: number; readonly to: number; readonly insert: string } {
	const shorter = Math.min(from.length, to.length);
	let start = 0;
	while (start < shorter && from.charCodeAt(start) === to.charCodeAt(start)) start++;
	let end = 0;
	while (end < shorter - start && from.charCodeAt(from.length - 1 - end) === to.charCodeAt(to.length - 1 - end)) end++;
	return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}
