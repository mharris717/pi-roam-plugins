// Names only this plugin's own facets share: the live view's socket messages, and the staging of a display's password.

import {
	int,
	lit,
	method,
	num,
	obj,
	oneOf,
	Server,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { browserPlugin } from "./plugin.ts";

/** The paths of the live view's and the display's sockets; a ticket follows. */
export const WATCH_PATH = browserPlugin.route("watch");
export const SCREEN_PATH = browserPlugin.route("screen");

/** The close of a socket whose access changed or whose address was used up: the page asks for a new one. */
export const CLOSE_AGAIN = 4000;

/** The close when the display can't be reached or refuses its password: the reason names why; the person tries again. */
export const CLOSE_DISPLAY = 4502;

/** Why a display was not shown: the close's reason, and the key of the words for it. */
export const DISPLAY_REASONS = [
	"displayUnreachable",
	"displayNotVnc",
	"displayNeedsPassword",
	"displayBadPassword",
	"displayNoSecurity",
] as const;

/** Why a display was not shown (see above). */
export type DisplayReason = (typeof DISPLAY_REASONS)[number];

/** How often the server pings a socket: one silent for three of these is dead. */
export const PING_MS = 15_000;

/** Modifier keys held, as Chromium counts them: Alt 1, Control 2, Meta 4, Shift 8. */
const Modifiers = int({ min: 0, max: 15 });

/** A point of the viewport, in its CSS pixels. */
const POINT = { x: num({ min: 0, max: 10_000 }), y: num({ min: 0, max: 10_000 }) };

/** What a page sends on the live view's socket: a person's pointer, wheel, keys and pasted text. */
export const WatchInput = union([
	obj({
		type: lit("pointer"),
		does: oneOf("move", "down", "up"),
		...POINT,
		button: oneOf("none", "left", "middle", "right"),
		buttons: int({ min: 0, max: 31 }),
		clicks: int({ min: 0, max: 3 }),
		modifiers: Modifiers,
	}),
	obj({
		type: lit("wheel"),
		...POINT,
		dx: num({ min: -10_000, max: 10_000 }),
		dy: num({ min: -10_000, max: 10_000 }),
		modifiers: Modifiers,
	}),
	obj({
		type: lit("key"),
		does: oneOf("down", "up"),
		key: str({ min: 1, max: 40 }),
		code: str({ max: 40 }),
		keyCode: int({ min: 0, max: 255 }),
		modifiers: Modifiers,
	}),
	obj({ type: lit("text"), text: str({ min: 1, max: 20_000 }) }),
]);

/** What a page sends on the live view's socket (see the schema). */
export type WatchInput = Static<typeof WatchInput>;

/** What the server sends as text on the live view's socket; a binary frame is a JPEG of the shown tab. */
export type WatchMessage = { readonly type: "ping" } | { readonly type: "blank" };

/** A person's way to hand over a display's password before the display is made: it answers a handle for the make. */
export const DisplayDraft = browserPlugin.remote("display-draft", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		stagePassword: method(obj({ password: str({ min: 1, max: 256 }) }), obj({ handle: str() })),
	},
});
