// The address of the draw.io editor: draw.io's public embed host, or a copy of your own.

/** draw.io's own host for embedding the editor. */
export const DEFAULT_EDITOR_URL = "https://embed.diagrams.net/";

/** The server's environment variable naming another copy of the editor. */
export const EDITOR_URL_VARIABLE = "PI_ROAM_DRAWIO_URL";

/** The editor's address `configured` says, or `undefined` for one that is no plain http(s) address. */
export function editorUrl(configured: string | undefined): string | undefined {
	const text = configured?.trim() ?? "";
	if (text === "") return DEFAULT_EDITOR_URL;
	if (!URL.canParse(text)) return undefined;
	const url = new URL(text);
	if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username !== "" || url.password !== "")
		return undefined;
	url.search = "";
	url.hash = "";
	return url.href;
}

/** The address a frame loads: the editor at `base` speaking its JSON protocol, or its viewer for a file one can't change. */
export function frameUrl(base: string, options: { readonly editable: boolean; readonly narrow: boolean }): string {
	const url = new URL(base);
	const params = {
		embed: "1",
		proto: "json",
		configure: "1",
		spin: "1",
		// The features that send a diagram to draw.io's servers are off: it stays in the browser.
		stealth: "1",
		dark: "auto",
		// Every edit is saved as it is made: no Save, Save & exit or Exit.
		noSaveBtn: "1",
		saveAndExit: "0",
		noExitBtn: "1",
		...(options.editable ? { libraries: "1", ui: options.narrow ? "min" : "kennedy" } : { chrome: "0", nav: "1" }),
	};
	for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
	return url.href;
}
