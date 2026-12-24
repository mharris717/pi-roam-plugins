// Where the plugin's own copy of the draw.io editor is served, and the address a frame loads it at.

import { DARK_KEY } from "./frame-start.ts";

/** The draw.io release `vendor/drawio/editor.zip` holds: in the address, so a browser may keep its files for good. */
export const EDITOR_VERSION = "33.0.9";

/** The path of the editor's files. */
export const EDITOR_PATH = "/x/rcarmo.drawio/editor";

/**
 * What the editor's frame may do: never `allow-same-origin`, which would make its scripts the page's, nor navigate the
 * page. A link in a diagram opens as an ordinary page.
 */
export const FRAME_SANDBOX =
	"allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox";

/**
 * The address a frame loads: the editor speaking its JSON protocol, or its viewer for a file one can't change, which fits
 * the drawing, not the sheet it is on, and leaves pages and zoom to the bar above it (`viewer.tsx`).
 */
export function frameAddress(options: {
	readonly editable: boolean;
	readonly narrow: boolean;
	/** Whether Pi Roam is dark; the frame is told of a change (`frame-start.ts`). */
	readonly dark: boolean;
	/** The reader's language; the browser's without one. */
	readonly locale: string | undefined;
}): string {
	const params = new URLSearchParams({
		embed: "1",
		proto: "json",
		configure: "1",
		spin: "1",
		// The features that send a diagram to draw.io's servers are off.
		stealth: "1",
		// What `auto` follows is Pi Roam's own.
		dark: "auto",
		[DARK_KEY]: options.dark ? "1" : "0",
		...(options.locale === undefined ? {} : { lang: options.locale.toLowerCase() }),
		// Every edit is saved as it is made: no Save, Save & exit or Exit.
		noSaveBtn: "1",
		saveAndExit: "0",
		noExitBtn: "1",
		...(options.editable
			? { libraries: "1", ui: options.narrow ? "min" : "kennedy" }
			: { chrome: "0", nav: "1", pv: "0", toolbar: "0" }),
	});
	return `${EDITOR_PATH}/${EDITOR_VERSION}/index.html?${params}`;
}
