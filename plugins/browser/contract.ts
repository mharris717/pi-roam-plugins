// What `rcarmo.browser` declares for every host: the managed browser (`rcarmo.browser.cdp`) and the VNC remote
// display (`rcarmo.browser.display`), with the shapes their methods take and answer.

import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { browserPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** A managed browser's view and a remote display's view. */
export const BrowserView = browserPlugin.view("browser");
export const DisplayView = browserPlugin.view("display");

/** The size of a managed browser's window, in CSS pixels: what agents' coordinates and people's pointers are in. */
export const VIEWPORT = { width: 1280, height: 800 } as const;

/** An address a browser may be sent to: http or https. */
export const WebAddress = str({ min: 1, max: 4096, pattern: "^[hH][tT][tT][pP][sS]?://[^\\s]+$" });

/** Whether a managed browser's Chromium runs. */
export const BrowserStatus = oneOf("stopped", "starting", "running", "failed");

/** Whether a managed browser's Chromium runs (see the schema). */
export type BrowserStatus = Static<typeof BrowserStatus>;

/** A tab's id: Chromium's own, new each time the browser starts. */
export const TabId = str({ min: 1, max: 100, pattern: "^[A-Za-z0-9-]+$" });

/**
 * What a page asked of its person that a managed browser settled by itself: a message (`alert`) it closed, a question
 * it answered with Cancel, and a download or a choice of files it refused. `text`: the message, or the file's name.
 */
export const Notice = obj({ kind: oneOf("alert", "question", "download", "upload"), text: str() });

/** What a page asked of its person (see the schema). */
export type Notice = Static<typeof Notice>;

/** One tab: where it is, its title, whether it is the shown one, whether it still loads, and its last notice. */
export const Tab = obj({
	tab: TabId,
	url: str(),
	title: str(),
	active: bool(),
	loading: bool(),
	notice: union([Notice, nul()]),
});

/** One tab (see the schema). */
export type Tab = Static<typeof Tab>;

/** The tabs a managed browser holds at most: a page opening more has the newest closed. */
export const TABS_MAX = 12;

/** Which tab a call acts on: the shown one when left out. */
const TAB = { tab: opt(TabId) };

/** Where a tab is, and what its page asked since the last action on it began. */
const PAGE = { tab: TabId, url: str(), title: str(), notices: arr(Notice) };

/** What an action answers: the tab it acted on, and where that is now. */
export const TabAnswer = obj(PAGE);

/** What an action answers (see the schema). */
export type TabAnswer = Static<typeof TabAnswer>;

/** An element of the last inspection of a tab: `e` and its number. */
export const ElementRef = str({ min: 2, max: 12, pattern: "^e[0-9]+$" });

/**
 * A page as an inspection reads it: its accessibility tree, a line per element, those a call can act on with their
 * `ref`; cut at `SNAPSHOT_MAX` characters (`cut`).
 */
export const Inspection = obj({ ...PAGE, snapshot: str(), cut: bool() });

/** A page as an inspection reads it (see the schema). */
export type Inspection = Static<typeof Inspection>;

/** The characters an inspection answers at most. */
export const SNAPSHOT_MAX = 48 * 1024;

/** How a wait for a page ended: `met` when it came to what was waited for. */
export const WaitAnswer = obj({ ...PAGE, met: bool() });

/** A message of a page's console: what it logged, an error nobody caught, or a load that failed. */
export const ConsoleMessage = obj({ level: oneOf("debug", "info", "warning", "error"), text: str() });

/** A message of a page's console (see the schema). */
export type ConsoleMessage = Static<typeof ConsoleMessage>;

/** A page's console since it was opened, the oldest first; only the last `CONSOLE_MAX` are kept. */
export const ConsoleAnswer = obj({ ...PAGE, messages: arr(ConsoleMessage) });

/** A page's console (see the schema). */
export type ConsoleAnswer = Static<typeof ConsoleAnswer>;

/** How many messages of its console a page keeps. */
export const CONSOLE_MAX = 100;

/** Where a click lands: an element, or a point of the viewport in CSS pixels. */
export const ClickAt = union([
	obj({ kind: lit("element"), ref: ElementRef }),
	obj({ kind: lit("point"), x: num({ min: 0, max: 100_000 }), y: num({ min: 0, max: 100_000 }) }),
]);

/** Where a click lands (see the schema). */
export type ClickAt = Static<typeof ClickAt>;

/** The tallest and widest part of a page one picture shows: a taller one would reach a model too small to read. */
export const PICTURE_MAX = { width: 2000, height: 2000 } as const;

/** Where a picture of the whole page starts, in CSS pixels from the page's top. */
export const PictureTop = int({ min: 0, max: 1_000_000 });

/** A picture of a page: a JPEG, base64, its size in pixels, and how tall the whole page is. */
export const Screenshot = obj({
	...PAGE,
	data: str(),
	width: int({ min: 0 }),
	height: int({ min: 0 }),
	pageHeight: int({ min: 0 }),
});

/** A picture of a page (see the schema). */
export type Screenshot = Static<typeof Screenshot>;

/** What a managed browser is made with: the page it starts at. */
export const BrowserInput = obj({ home: WebAddress });

/** What a managed browser is made with (see the schema). */
export type BrowserInput = Static<typeof BrowserInput>;

/** A managed browser: a headless Chromium on the machine Pi Roam runs on, started when it is first used. */
export const BrowserKind = browserPlugin.thing("cdp", {
	version: 1,
	make: { atLeast: editor },
	state: {
		home: str(),
		status: BrowserStatus,
		/** Why it failed to start or ended by itself, in the server's words; `null` for neither. */
		problem: union([str(), nul()]),
		tabs: arr(Tab),
	},
	methods: {
		/** Where the page connects to see the shown tab live, for one use; the socket drives it only with Control. */
		watchSocket: method(obj({}), obj({ url: str() })),
		/** With `find`, only the elements whose line has that text, each under the ones around it. */
		inspect: method(obj({ ...TAB, find: opt(str({ min: 1, max: 200 })) }), Inspection),
		/** Waits until the page shows `text`, or no longer does with `gone`; `met` says whether it came to that. */
		waitFor: method(
			obj({ ...TAB, text: str({ min: 1, max: 200 }), gone: opt(bool()), seconds: opt(int({ min: 1, max: 30 })) }),
			WaitAnswer,
		),
		console: method(obj(TAB), ConsoleAnswer),
		/** A picture of the viewport, or with `fullPage` of the page from `top` on, `PICTURE_MAX` of it. */
		screenshot: method(obj({ ...TAB, fullPage: opt(bool()), top: opt(PictureTop) }), Screenshot),
		/** Starts Chromium at its home page; nothing when it runs. */
		start: method(obj({}), nul()),
		/** Ends Chromium and forgets its profile: cookies, sign-ins, storage. */
		stop: method(obj({}), nul()),
		openTab: method(obj({ url: opt(WebAddress) }), TabAnswer),
		closeTab: method(obj({ tab: TabId }), nul()),
		showTab: method(obj({ tab: TabId }), TabAnswer),
		navigate: method(obj({ ...TAB, url: WebAddress }), TabAnswer),
		travel: method(obj({ ...TAB, to: oneOf("back", "forward", "reload") }), TabAnswer),
		click: method(
			obj({
				...TAB,
				at: ClickAt,
				button: opt(oneOf("left", "middle", "right")),
				clicks: opt(int({ min: 1, max: 3 })),
			}),
			TabAnswer,
		),
		/** Moves the pointer there and leaves it: menus and hints open. */
		hover: method(obj({ ...TAB, at: ClickAt }), TabAnswer),
		/** Types into an element (the focused one without `ref`), after emptying it with `clear`. */
		type: method(
			obj({ ...TAB, ref: opt(ElementRef), text: str({ max: 20_000 }), clear: opt(bool()), submit: opt(bool()) }),
			TabAnswer,
		),
		/** Presses a key, with its modifiers before it: `Enter`, `Control+A`, `Shift+Tab`. */
		press: method(obj({ ...TAB, key: str({ min: 1, max: 60 }) }), TabAnswer),
	},
	ticks: {
		read: {
			label: messages.message("tickWatch"),
			gives: ["home", "status", "problem", "tabs", "watchSocket", "inspect", "waitFor", "console", "screenshot"],
			atLeast: viewer,
		},
		// Control also needs the machine Pi Roam runs on (Use for people, Work for agents), checked at each call: the
		// browser reaches what that machine reaches.
		control: {
			label: messages.message("tickControl"),
			gives: [
				"read",
				"start",
				"stop",
				"openTab",
				"closeTab",
				"showTab",
				"navigate",
				"travel",
				"click",
				"hover",
				"type",
				"press",
			],
			atLeast: participant,
		},
	},
	input: BrowserInput,
});

/** A managed browser's id. */
export type BrowserId = IdOf<typeof BrowserKind>;

/** A managed browser's id, checked at the wire. */
export const BrowserId = str<BrowserId>({ min: 1, max: 200 });

/** A VNC server's host: a name or an address, no scheme, no port. */
export const DisplayHost = str({ min: 1, max: 253, pattern: "^[A-Za-z0-9_.:-]+$" });

/** A VNC server's port. */
export const DisplayPort = int({ min: 1, max: 65_535 });

/** A VNC server's address. */
export const DisplayAddress = obj({ host: DisplayHost, port: DisplayPort });

/** A VNC server's address (see the schema). */
export type DisplayAddress = Static<typeof DisplayAddress>;

/** The port VNC's first display listens on. */
export const VNC_PORT = 5900;

/** What a display is made with; `password`: the handle of one staged through `DisplayDraft`, never the password. */
export const DisplayInput = obj({ address: DisplayAddress, password: opt(str({ min: 1, max: 100 })) });

/** What a display is made with (see the schema). */
export type DisplayInput = Static<typeof DisplayInput>;

/** A remote display: a VNC server Pi Roam's server connects to for the people who open it. */
export const DisplayKind = browserPlugin.thing("display", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: { address: DisplayAddress, hasPassword: bool() },
	methods: {
		/** Where the page connects to the display, for one use; it carries keys and clicks only with Control. */
		screenSocket: method(obj({}), obj({ url: str(), control: bool() })),
	},
	ticks: {
		read: {
			label: messages.message("tickWatch"),
			for: "people",
			gives: ["address", "hasPassword", "screenSocket"],
			atLeast: viewer,
		},
		// A flag, read at the place the display is opened through: a session's own Editors drive a display from above.
		control: { label: messages.message("tickControl"), for: "people", atLeast: editor, here: true },
	},
	input: DisplayInput,
});

/** A remote display's id. */
export type DisplayId = IdOf<typeof DisplayKind>;

/** A remote display's id, checked at the wire. */
export const DisplayId = str<DisplayId>({ min: 1, max: 200 });
