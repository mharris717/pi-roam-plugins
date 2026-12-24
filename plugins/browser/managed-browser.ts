// One managed browser on the server: its Chromium (`chromium.ts`), its tabs, what agents and people do in them, and the
// live picture of the shown tab. Its connections leave through its gate (`egress.ts`), and every request a page makes is
// judged before it leaves (`Fetch`): what `judge` refuses fails in the page and is said to whoever navigated.
//
// Requests are intercepted for the whole browser, before its first page: no page or worker is there without it.
// An action on a tab shows it: people see what the agents do, and Chromium draws only the tab in front.

import { invalid } from "@earendil-works/pi-roam/v1";
import { type CdpEvent, type CdpObject, CdpPipe } from "./cdp.ts";
import { type Chromium, findChromium, startChromium } from "./chromium.ts";
import {
	type ClickAt,
	CONSOLE_MAX,
	type ConsoleAnswer,
	type ConsoleMessage,
	type Inspection,
	type Notice,
	PICTURE_MAX,
	type Screenshot,
	SNAPSHOT_MAX,
	TABS_MAX,
	type Tab,
	type TabAnswer,
	VIEWPORT,
} from "./contract.ts";
import { EgressGate } from "./egress.ts";
import { keyEvent, keyPressOf } from "./keys.ts";
import { messages } from "./messages.ts";
import type { WatchInput } from "./own.ts";
import { PICKER_SCRIPT } from "./picker.ts";
import { drawTree, type ElementAt, type FrameTree, foundIn } from "./snapshot.ts";

/** What a managed browser shows of itself. */
export type BrowserState = {
	readonly status: "stopped" | "starting" | "running" | "failed";
	readonly problem: string | null;
	readonly tabs: readonly Tab[];
};

/** Someone watching the shown tab: a JPEG per change, or word that no tab is shown. */
export type Watcher = { frame(jpeg: Buffer): void; blank(): void };

/** What a managed browser is made with. */
export type ManagedBrowserOptions = {
	readonly home: () => string;
	/** The folder its profiles are made in. */
	readonly folder: () => Promise<string>;
	/** Why it may not start now (too many run already); `undefined`: it may. */
	readonly full: () => Error | undefined;
	/** Why the browser may not reach `url` now; `undefined`: it may. */
	readonly judge: (url: string) => Error | undefined;
	/** Whether what `judge` answers now depends on more of an address than its host. */
	readonly byPath: () => boolean;
	/** Told after each change of its state. */
	readonly onChange: () => void;
};

/** The state of a browser that never started. */
export const STOPPED: BrowserState = { status: "stopped", problem: null, tabs: [] };

/** How long an action waits for the page it opened to load; past it the answer says where the tab is by then. */
const LOAD_MS = 20_000;

/** How long a page that is given up may take to stop loading. */
const GIVE_UP_MS = 2000;

/** How long after an action a navigation it caused has to begin. */
const SETTLE_MS = 150;

/** How long a browser nobody watches or uses runs on. */
export const IDLE_MS = 30 * 60_000;

/** How often a running browser's tabs are read again, and its use is looked at. */
const REFRESH_MS = 1000;

/** How much of a page's outline a search reads. */
const SEARCHED_MAX = 2 * 1024 * 1024;

/** How often a wait looks at the page. */
const WAIT_MS = 250;

/** How many notices a tab keeps. */
const NOTICES_MAX = 5;

type OpenTab = {
	readonly id: string;
	session: string;
	url: string;
	title: string;
	loading: boolean;
	/** Whether what it loads has begun to arrive: until then the tab stands on the page before. */
	arrived: boolean;
	/** When what it loads was begun. */
	since: number;
	/** What its page asked since the last action or press in it began. */
	notices: Notice[];
	console: ConsoleMessage[];
	/** Why the last navigation was refused by `judge`. */
	refused: Error | undefined;
	refs: Map<string, ElementAt>;
	names: Map<string, string>;
	readonly waiting: Set<() => void>;
};

/** A frame living in a process of its own: its session, the session of the frame around it, and its frame id. */
type RemoteFrame = { readonly session: string; readonly parent: string; readonly frame: string };

/** One managed browser. */
export class ManagedBrowser {
	readonly #options: ManagedBrowserOptions;
	#state: BrowserState = STOPPED;
	#starting: Promise<void> | undefined;
	#chromium: Chromium | undefined;
	#gate: EgressGate | undefined;
	#cdp: CdpPipe | undefined;
	readonly #tabs = new Map<string, OpenTab>();
	readonly #frames = new Map<string, RemoteFrame>();
	#shown: string | undefined;
	/** The session whose picture is being sent, and its last frame (what a new watcher sees first). */
	#cast: { readonly session: string; last: Buffer | undefined } | undefined;
	readonly #watchers = new Set<Watcher>();
	#used = Date.now();
	#tick: ReturnType<typeof setInterval> | undefined;
	#nextRef = 1;
	/** Whether pages load past their site's service worker now (`#pastWorkers`). */
	#bypassing = false;
	/** Rises with each start and stop: what an ended Chromium says of itself after another began is dropped. */
	#life = 0;

	constructor(options: ManagedBrowserOptions) {
		this.#options = options;
	}

	get state(): BrowserState {
		return this.#state;
	}

	/** Starts Chromium at the home page, once; a start under way is waited for. */
	async start(): Promise<void> {
		this.#used = Date.now();
		if (this.#state.status === "running") return;
		this.#starting ??= this.#start().finally(() => {
			this.#starting = undefined;
		});
		await this.#starting;
	}

	/** Ends Chromium, its profile and its gate; resolves once they are gone. */
	async stop(problem: string | null = null): Promise<void> {
		this.#life++;
		clearInterval(this.#tick);
		const chromium = this.#chromium;
		this.#chromium = undefined;
		const cdp = this.#cdp;
		this.#cdp = undefined;
		cdp?.close();
		this.#gate?.close();
		this.#gate = undefined;
		for (const tab of this.#tabs.values()) this.#wake(tab);
		this.#tabs.clear();
		this.#frames.clear();
		this.#shown = undefined;
		this.#cast = undefined;
		for (const watcher of this.#watchers) watcher.blank();
		this.#set({ status: problem === null ? "stopped" : "failed", problem, tabs: [] });
		chromium?.kill();
		await chromium?.ended;
	}

	/** Device policy changed: pages it no longer allows are left, and connections it no longer allows end. */
	recheck(): void {
		this.#gate?.recheck();
		if (this.#bypassing !== this.#options.byPath()) {
			this.#bypassing = !this.#bypassing;
			for (const { session } of [...this.#tabs.values(), ...this.#frames.values()]) this.#pastWorkers(session);
		}
		for (const tab of this.#tabs.values()) {
			if (isWeb(tab.url) && this.#options.judge(tab.url) !== undefined)
				this.#cdp?.tell("Page.navigate", { url: "about:blank" }, tab.session);
		}
	}

	/** Watches the shown tab until the answer is called. */
	watch(watcher: Watcher): () => void {
		this.#used = Date.now();
		this.#watchers.add(watcher);
		if (this.#cast?.last !== undefined) watcher.frame(this.#cast.last);
		else watcher.blank();
		this.#castShown();
		return () => {
			this.#used = Date.now();
			this.#watchers.delete(watcher);
			this.#castShown();
		};
	}

	/** Does what a person did on the live view to the shown tab. */
	input(input: WatchInput): void {
		const tab = this.#shown === undefined ? undefined : this.#tabs.get(this.#shown);
		if (tab === undefined || this.#cdp === undefined) return;
		this.#used = Date.now();
		if (input.type === "key" ? input.does === "down" : input.type === "pointer" && input.does === "down") {
			tab.notices = [];
			this.#told();
		}
		switch (input.type) {
			case "pointer": {
				const type = { move: "mouseMoved", down: "mousePressed", up: "mouseReleased" }[input.does];
				const { x, y, button, buttons, modifiers } = input;
				const params = { type, x, y, button, buttons, modifiers, clickCount: input.clicks };
				this.#cdp.tell("Input.dispatchMouseEvent", params, tab.session);
				return;
			}
			case "wheel": {
				const { x, y, dx, dy, modifiers } = input;
				const params = { type: "mouseWheel", x, y, deltaX: dx, deltaY: dy, modifiers };
				this.#cdp.tell("Input.dispatchMouseEvent", params, tab.session);
				return;
			}
			case "key":
				this.#cdp.tell("Input.dispatchKeyEvent", keyEvent(input, input.does), tab.session);
				return;
			case "text":
				this.#cdp.tell("Input.insertText", { text: input.text }, tab.session);
				return;
		}
	}

	async open(url: string | undefined): Promise<TabAnswer> {
		if (url !== undefined) this.#check(url);
		await this.start();
		if (this.#tabs.size >= TABS_MAX) {
			throw invalid("args", `browser: ${TABS_MAX} tabs are open already: close one first`, {
				message: messages.message("tooManyTabs", TABS_MAX),
			});
		}
		const tab = await this.#newTab();
		if (url !== undefined) await this.#go(tab, url);
		return answerOf(tab);
	}

	async close(id: string): Promise<void> {
		const tab = this.#tab(id);
		// Without a page Chromium would show nothing at all: the last one makes room for an empty one.
		if (this.#tabs.size === 1) await this.#newTab();
		const gone = new Promise<void>((resolve) => tab.waiting.add(resolve));
		await this.#send("Target.closeTarget", { targetId: tab.id });
		await within(gone, LOAD_MS);
	}

	async show(id: string): Promise<TabAnswer> {
		const tab = this.#tab(id);
		await this.#showTab(tab);
		return answerOf(tab);
	}

	async navigate(id: string | undefined, url: string): Promise<TabAnswer> {
		this.#check(url);
		const tab = await this.#acting(id);
		await this.#go(tab, url);
		return answerOf(tab);
	}

	async travel(id: string | undefined, to: "back" | "forward" | "reload"): Promise<TabAnswer> {
		const tab = await this.#acting(id);
		if (to === "reload") await this.#send("Page.reload", {}, tab.session);
		else {
			const { currentIndex, entries } = await this.#send("Page.getNavigationHistory", {}, tab.session);
			const entry = entries[currentIndex + (to === "back" ? -1 : 1)];
			if (entry === undefined) {
				throw invalid("args", `browser: there is no page to go ${to} to`, {
					message: messages.message("noHistory"),
				});
			}
			await this.#send("Page.navigateToHistoryEntry", { entryId: entry.id }, tab.session);
		}
		await this.#settle(tab);
		return answerOf(tab);
	}

	async click(
		id: string | undefined,
		at: ClickAt,
		button: "left" | "middle" | "right",
		clicks: number,
	): Promise<TabAnswer> {
		const tab = await this.#touching(id);
		const { x, y } = at.kind === "point" ? at : await this.#centerOf(tab, at.ref);
		const bit = { left: 1, right: 2, middle: 4 }[button];
		await this.#send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, tab.session);
		for (let clickCount = 1; clickCount <= clicks; clickCount++) {
			const press = { x, y, button, clickCount };
			await this.#send("Input.dispatchMouseEvent", { type: "mousePressed", buttons: bit, ...press }, tab.session);
			await this.#send("Input.dispatchMouseEvent", { type: "mouseReleased", buttons: 0, ...press }, tab.session);
		}
		await this.#settle(tab);
		return answerOf(tab);
	}

	async hover(id: string | undefined, at: ClickAt): Promise<TabAnswer> {
		const tab = await this.#touching(id);
		const { x, y } = at.kind === "point" ? at : await this.#centerOf(tab, at.ref);
		await this.#send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, tab.session);
		await this.#settle(tab);
		return answerOf(tab);
	}

	async type(
		id: string | undefined,
		{ ref, text, clear, submit }: { ref: string | undefined; text: string; clear: boolean; submit: boolean },
	): Promise<TabAnswer> {
		const tab = await this.#touching(id);
		const at = ref === undefined ? undefined : this.#element(tab, ref);
		const picked = at === undefined ? false : await this.#onElement(at, FOCUS, [clear, text]);
		if (at === undefined && clear) await this.#press(tab, process.platform === "darwin" ? "Meta+A" : "Control+A");
		if (picked !== true) {
			if (text !== "") await this.#send("Input.insertText", { text }, at?.session ?? tab.session);
			else if (clear) await this.#press(tab, "Delete");
		}
		if (submit) await this.#press(tab, "Enter");
		await this.#settle(tab);
		return answerOf(tab);
	}

	async press(id: string | undefined, key: string): Promise<TabAnswer> {
		if (keyPressOf(key) === undefined) {
			throw invalid("args", `browser: ${key} is no key`, { message: messages.message("unknownKey", key) });
		}
		const tab = await this.#touching(id);
		await this.#press(tab, key);
		await this.#settle(tab);
		return answerOf(tab);
	}

	async inspect(id: string | undefined, find?: string): Promise<Inspection> {
		const tab = await this.#looking(id);
		const { frameTree } = await this.#send("Page.getFrameTree", {}, tab.session);
		const tree = await this.#read(tab.session, frameTree);
		const drawn = drawTree(tree, (at) => this.#refOf(tab, at), find === undefined ? SNAPSHOT_MAX : SEARCHED_MAX);
		const { text, cut } = find === undefined ? drawn : foundIn(drawn.text, find, SNAPSHOT_MAX);
		return { ...answerOf(tab), snapshot: text, cut: cut || drawn.cut };
	}

	/** Waits until the page's outline has `text` (or lacks it, with `gone`), `ms` at most; `met`: whether it did. */
	async waitFor(
		id: string | undefined,
		{ text, gone, ms }: { text: string; gone: boolean; ms: number },
		signal: AbortSignal | undefined,
	): Promise<TabAnswer & { met: boolean }> {
		const tab = this.#tab(id);
		const deadline = Date.now() + ms;
		for (;;) {
			// A page being left has no outline to read for a moment, nor one that has not answered yet: looked at again.
			const seen = isAwaited(tab)
				? undefined
				: await this.inspect(tab.id, text).then(
						({ snapshot }) => snapshot !== "",
						() => undefined,
					);
			const met = seen !== undefined && seen !== gone;
			if (met || Date.now() >= deadline) return { ...answerOf(this.#tab(tab.id)), met };
			signal?.throwIfAborted();
			await sleep(WAIT_MS);
		}
	}

	/** What the page's console said since it was opened. */
	console(id: string | undefined): ConsoleAnswer {
		const tab = this.#tab(id);
		return { ...answerOf(tab), messages: [...tab.console] };
	}

	/** A picture of the viewport, or of the page from `top` on. */
	async screenshot(id: string | undefined, top: number | undefined): Promise<Screenshot> {
		const tab = await this.#looking(id);
		const { cssContentSize, cssVisualViewport } = await this.#send("Page.getLayoutMetrics", {}, tab.session);
		const pageHeight = Math.max(1, Math.ceil(cssContentSize.height));
		const y = Math.min(top ?? 0, pageHeight - 1);
		const clip =
			top === undefined
				? { x: cssVisualViewport.pageX, y: cssVisualViewport.pageY, ...VIEWPORT }
				: {
						x: 0,
						y,
						width: Math.max(1, Math.min(Math.ceil(cssContentSize.width), PICTURE_MAX.width)),
						height: Math.min(pageHeight - y, PICTURE_MAX.height),
					};
		const { data } = await this.#send(
			"Page.captureScreenshot",
			{ format: "jpeg", quality: 80, clip: { ...clip, scale: 1 }, captureBeyondViewport: top !== undefined },
			tab.session,
		);
		return { ...answerOf(tab), data, width: clip.width, height: clip.height, pageHeight };
	}

	async #start(): Promise<void> {
		const { judge } = this.#options;
		const home = this.#options.home();
		this.#check(home);
		const full = this.#options.full();
		if (full !== undefined) throw full;
		const life = ++this.#life;
		this.#bypassing = this.#options.byPath();
		this.#set({ status: "starting", problem: null, tabs: [] });
		try {
			const path = findChromium();
			if (path === undefined) {
				throw invalid("args", "browser: no Chromium found on the machine Pi Roam runs on", {
					message: messages.message("noChromium"),
				});
			}
			const gate = await EgressGate.open((url) => judge(url) === undefined);
			if (life !== this.#life) return gate.close();
			this.#gate = gate;
			const chromium = await startChromium(path, await this.#options.folder(), gate.port);
			if (life !== this.#life) return chromium.kill();
			this.#chromium = chromium;
			const cdp = new CdpPipe(
				chromium.output,
				chromium.input,
				(event) => {
					if (life === this.#life) this.#event(event);
				},
				() => {
					if (life === this.#life) void this.stop(endedWords(chromium.said()));
				},
			);
			this.#cdp = cdp;
			await cdp.send("Browser.getVersion");
			await cdp.send("Browser.setDownloadBehavior", { behavior: "deny", eventsEnabled: true });
			await cdp.send("Target.setDiscoverTargets", { discover: true });
			await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
			await cdp.send("Target.setAutoAttach", attachTo("page"));
			const tab = this.#tabs.values().next().value ?? (await this.#newTab());
			if (life !== this.#life) throw closed();
			this.#tick = setInterval(() => {
				if (this.#watchers.size === 0 && Date.now() - this.#used > IDLE_MS) void this.stop();
				else {
					// Asked for just as another page takes the tab over, Chromium may send no picture at all: asked again.
					if (this.#cast !== undefined && this.#cast.last === undefined) this.#drawShown();
					void this.#refresh().catch(() => {});
				}
			}, REFRESH_MS);
			this.#tick.unref();
			this.#set({ ...this.#state, status: "running" });
			await this.#showTab(tab);
			// The home page failing to load is the page's to show, not a browser that failed to start.
			await this.#go(tab, home).catch(() => {});
		} catch (error) {
			if (life !== this.#life) {
				// Ended while it started: `stop` said why already.
				if (this.#state.problem === null) throw closed();
				throw invalid("args", `browser: ${this.#state.problem}`, {
					message: messages.message("chromiumFailed", this.#state.problem),
				});
			}
			const problem = error instanceof Error ? error.message.replace(/^browser: /, "") : String(error);
			await this.stop(problem);
			throw error;
		}
	}

	#set(state: BrowserState): void {
		this.#state = state;
		this.#options.onChange();
	}

	/** Tells the tabs again as they are now. */
	#told(): void {
		const tabs = [...this.#tabs.values()].map((tab): Tab => {
			const { id, loading } = tab;
			// A page chooses its title and address: only so much of each is kept.
			const page = { url: tab.url.slice(0, 4096), title: tab.title.slice(0, 300) };
			return { tab: id, ...page, active: id === this.#shown, loading, notice: tab.notices.at(-1) ?? null };
		});
		if (JSON.stringify(tabs) !== JSON.stringify(this.#state.tabs)) this.#set({ ...this.#state, tabs });
	}

	#send(method: string, params: CdpObject = {}, session?: string): Promise<CdpObject> {
		if (this.#cdp === undefined) return Promise.reject(closed());
		return this.#cdp.send(method, params, session);
	}

	#check(url: string): void {
		const refusal = this.#options.judge(url);
		if (refusal !== undefined) throw refusal;
	}

	/** The tab `id` names, the shown one without it; refused when it is gone or the browser is stopped. */
	#tab(id: string | undefined): OpenTab {
		this.#used = Date.now();
		if (this.#cdp === undefined) throw closed();
		const tab = this.#tabs.get(id ?? this.#shown ?? "");
		if (tab === undefined) throw invalid("args", "browser: no such tab", { message: messages.message("noTab") });
		return tab;
	}

	/** The tab an action is for, shown; the browser started for it. */
	async #acting(id: string | undefined): Promise<OpenTab> {
		await this.start();
		const tab = this.#tab(id);
		tab.refused = undefined;
		tab.notices = [];
		this.#told();
		await this.#showTab(tab);
		return tab;
	}

	/** The tab an act on its page is for, as `#acting` has it, once its page can take it. */
	async #touching(id: string | undefined): Promise<OpenTab> {
		const tab = await this.#acting(id);
		await this.#answered(tab);
		return tab;
	}

	/** The tab a look is at, once its page can be read. */
	async #looking(id: string | undefined): Promise<OpenTab> {
		const tab = this.#tab(id);
		await this.#answered(tab);
		return tab;
	}

	/** Waits until the page `tab` is leaving for answers or is given up: until then Chromium does nothing in the tab. */
	async #answered(tab: OpenTab): Promise<void> {
		if (isAwaited(tab)) await this.#loaded(tab, tab.since + LOAD_MS);
	}

	async #newTab(): Promise<OpenTab> {
		const { targetId } = await this.#send("Target.createTarget", { url: "about:blank" });
		// Its attachment is an event, sent before or after the answer.
		const deadline = Date.now() + LOAD_MS;
		while (!this.#tabs.has(targetId)) {
			if (this.#cdp === undefined || Date.now() > deadline) throw closed();
			await sleep(10);
		}
		const tab = this.#tabs.get(targetId)!;
		await this.#showTab(tab);
		return tab;
	}

	async #showTab(tab: OpenTab): Promise<void> {
		if (this.#shown === tab.id) return;
		this.#shown = tab.id;
		this.#told();
		await this.#send("Page.bringToFront", {}, tab.session);
		this.#castShown();
	}

	async #go(tab: OpenTab, url: string): Promise<void> {
		// Answered only once the page's server answers, which it may never do.
		const answer = await within(this.#send("Page.navigate", { url }, tab.session), LOAD_MS);
		if (answer === undefined) throw await this.#givenUp(tab);
		await this.#settle(tab);
		const { errorText } = answer;
		// An address that is a download opens no page: its notice says so.
		if (errorText !== undefined && !tab.notices.some(({ kind }) => kind === "download")) {
			throw invalid("args", `browser: ${url} did not open: ${errorText}`, {
				message: messages.message("notOpened", url, errorText),
			});
		}
	}

	/** Waits until what an action began to load has loaded, `LOAD_MS` at most; throws why it was refused. */
	async #settle(tab: OpenTab): Promise<void> {
		await sleep(SETTLE_MS);
		await this.#loaded(tab);
		await this.#titled(tab);
		if (tab.refused !== undefined) throw tab.refused;
	}

	/** Waits until `tab` has loaded, to `deadline` at most; a page that has not begun to arrive by then is given up. */
	async #loaded(tab: OpenTab, deadline = Date.now() + LOAD_MS): Promise<void> {
		while (tab.loading && this.#tabs.get(tab.id) === tab && Date.now() < deadline) {
			await within(new Promise<void>((resolve) => tab.waiting.add(resolve)), deadline - Date.now());
		}
		if (this.#tabs.get(tab.id) === tab && isAwaited(tab)) throw await this.#givenUp(tab);
	}

	/** Stops waiting for a page whose server does not answer, which would keep the tab from every use; the refusal. */
	async #givenUp(tab: OpenTab): Promise<Error> {
		await within(this.#send("Page.stopLoading", {}, tab.session), GIVE_UP_MS).catch(() => {});
		const seconds = LOAD_MS / 1000;
		return invalid("args", `browser: the page did not answer in ${seconds} seconds; the tab stays where it was`, {
			message: messages.message("noAnswer", seconds),
		});
	}

	/** Reads where `tab` is now: Chromium may keep the address as a page's title until it is asked. */
	async #titled(tab: OpenTab): Promise<void> {
		if (this.#tabs.get(tab.id) !== tab) return;
		const { targetInfo } = await this.#send("Target.getTargetInfo", { targetId: tab.id });
		tab.url = targetInfo.url;
		tab.title = targetInfo.title;
		this.#told();
	}

	/** Reads where every tab is: Chromium tells nobody of a title a page changes after it loaded. */
	async #refresh(): Promise<void> {
		const { targetInfos } = await this.#send("Target.getTargets");
		for (const { targetId, url, title } of targetInfos) {
			const tab = this.#tabs.get(targetId);
			if (tab !== undefined) Object.assign(tab, { url, title });
		}
		this.#told();
	}

	async #press(tab: OpenTab, key: string): Promise<void> {
		const press = keyPressOf(key)!;
		await this.#send("Input.dispatchKeyEvent", keyEvent(press, "down"), tab.session);
		await this.#send("Input.dispatchKeyEvent", keyEvent(press, "up"), tab.session);
	}

	/** The name of element `at` in `tab`: the same for as long as its page stays. */
	#refOf(tab: OpenTab, at: ElementAt): string {
		const key = `${at.session}:${at.node}`;
		let ref = tab.names.get(key);
		if (ref === undefined) {
			ref = `e${this.#nextRef++}`;
			tab.names.set(key, ref);
			tab.refs.set(ref, at);
		}
		return ref;
	}

	#element(tab: OpenTab, ref: string): ElementAt {
		const at = tab.refs.get(ref);
		if (at === undefined) throw staleRef(ref);
		return at;
	}

	/** Runs `code` (a function's source, `this` the element) on element `at`, scrolled into view; its answer. */
	async #onElement(at: ElementAt, code: string, args: readonly unknown[]): Promise<unknown> {
		try {
			await this.#send("DOM.scrollIntoViewIfNeeded", { backendNodeId: at.node }, at.session);
			const { object } = await this.#send("DOM.resolveNode", { backendNodeId: at.node }, at.session);
			const { result, exceptionDetails } = await this.#send(
				"Runtime.callFunctionOn",
				{
					objectId: object.objectId,
					functionDeclaration: code,
					arguments: args.map((value) => ({ value })),
					returnByValue: true,
				},
				at.session,
			);
			if (exceptionDetails !== undefined) throw new Error(exceptionDetails.text);
			return result.value;
		} catch {
			throw notActionable();
		}
	}

	/** The middle of element `ref` in the tab's viewport, scrolled into view. */
	async #centerOf(tab: OpenTab, ref: string): Promise<{ readonly x: number; readonly y: number }> {
		const at = this.#element(tab, ref);
		try {
			await this.#send("DOM.scrollIntoViewIfNeeded", { backendNodeId: at.node }, at.session);
			const { quads } = await this.#send("DOM.getContentQuads", { backendNodeId: at.node }, at.session);
			const quad = (quads as number[][]).find((each) => areaOf(each) > 0);
			if (quad === undefined) throw new Error("not drawn");
			const inner = centerOfQuad(quad);
			const outer = await this.#offsetOf(at.session);
			return { x: inner.x + outer.x, y: inner.y + outer.y };
		} catch {
			throw notActionable();
		}
	}

	/** Where the frame of `session` starts in its tab's viewport: a frame of another process counts from its own corner. */
	async #offsetOf(session: string): Promise<{ readonly x: number; readonly y: number }> {
		const frame = this.#frames.get(session);
		if (frame === undefined) return { x: 0, y: 0 };
		const { backendNodeId } = await this.#send("DOM.getFrameOwner", { frameId: frame.frame }, frame.parent);
		const { model } = await this.#send("DOM.getBoxModel", { backendNodeId }, frame.parent);
		const outer = await this.#offsetOf(frame.parent);
		return { x: model.content[0] + outer.x, y: model.content[1] + outer.y };
	}

	/** Reads the accessibility tree of `frameTree` in `session`, and of the frames inside it, wherever they live. */
	async #read(session: string, frameTree: CdpObject): Promise<FrameTree> {
		const frameId = frameTree.frame.id as string;
		const { nodes } = await this.#send("Accessibility.getFullAXTree", { frameId }, session);
		const inside = new Map<number, FrameTree>();
		const add = async (frame: string, read: () => Promise<FrameTree>) => {
			try {
				const { backendNodeId } = await this.#send("DOM.getFrameOwner", { frameId: frame }, session);
				inside.set(backendNodeId, await read());
			} catch {
				// The frame went while it was read: the page is shown without it.
			}
		};
		for (const child of (frameTree.childFrames ?? []) as readonly CdpObject[]) {
			await add(child.frame.id, () => this.#read(session, child));
		}
		for (const remote of this.#frames.values()) {
			if (remote.parent !== session) continue;
			await add(remote.frame, async () => {
				const { frameTree: tree } = await this.#send("Page.getFrameTree", {}, remote.session);
				return this.#read(remote.session, tree);
			});
		}
		return { session, nodes, inside };
	}

	/** Sends the shown tab's picture while someone watches, and nothing else's. */
	#castShown(): void {
		const tab = this.#shown === undefined ? undefined : this.#tabs.get(this.#shown);
		const session = this.#watchers.size === 0 ? undefined : tab?.session;
		if (this.#cast?.session === session) return;
		if (this.#cast !== undefined) this.#cdp?.tell("Page.stopScreencast", {}, this.#cast.session);
		this.#cast = session === undefined ? undefined : { session, last: undefined };
		this.#drawShown();
	}

	/** Asks for the pictures of the shown tab. */
	#drawShown(): void {
		if (this.#cast === undefined) return;
		const params = { format: "jpeg", quality: 70, maxWidth: VIEWPORT.width, maxHeight: VIEWPORT.height };
		this.#cdp?.tell("Page.startScreencast", params, this.#cast.session);
	}

	#wake(tab: OpenTab): void {
		for (const wake of tab.waiting) wake();
		tab.waiting.clear();
	}

	#event({ method, params, session }: CdpEvent): void {
		switch (method) {
			case "Target.attachedToTarget":
				this.#attached(params.sessionId, params.targetInfo, session);
				return;
			case "Target.detachedFromTarget":
				this.#frames.delete(params.sessionId);
				this.#cdp?.forget(params.sessionId);
				return;
			case "Target.targetInfoChanged": {
				const tab = this.#tabs.get(params.targetInfo.targetId);
				if (tab === undefined) return;
				tab.url = params.targetInfo.url;
				tab.title = params.targetInfo.title;
				this.#told();
				return;
			}
			case "Target.targetDestroyed":
				this.#closed(params.targetId);
				return;
			case "Fetch.requestPaused":
				this.#paused(params);
				return;
			case "Browser.downloadWillBegin":
				this.#noticed(
					this.#tabs.get(params.frameId) ?? this.#tabs.get(this.#shown ?? ""),
					"download",
					params.suggestedFilename,
				);
				return;
			case "Page.fileChooserOpened":
				this.#noticed(this.#tabOf(session), "upload", "");
				return;
		}
		const tab = [...this.#tabs.values()].find((each) => each.session === session);
		if (tab === undefined) return;
		switch (method) {
			case "Page.frameStartedLoading":
			case "Page.frameStoppedLoading": {
				if (params.frameId !== tab.id) return;
				tab.loading = method === "Page.frameStartedLoading";
				tab.arrived = !tab.loading;
				if (tab.loading) tab.since = Date.now();
				if (!tab.loading) {
					this.#wake(tab);
					void this.#titled(tab).catch(() => {});
				}
				this.#told();
				return;
			}
			case "Page.frameNavigated": {
				if (params.frame.parentId !== undefined) return;
				tab.arrived = true;
				// Every request was judged before it left; a page Chromium had by another way is left at once.
				if (isWeb(params.frame.url) && this.#options.judge(params.frame.url) !== undefined) {
					tab.refused = this.#options.judge(params.frame.url);
					this.#cdp?.tell("Page.navigate", { url: "about:blank" }, tab.session);
				}
				// Another page: its elements are not the ones named before.
				tab.refs = new Map();
				tab.names = new Map();
				tab.console = [];
				return;
			}
			case "Runtime.consoleAPICalled":
			case "Runtime.exceptionThrown":
			case "Log.entryAdded":
				tab.console = [...tab.console, consoleMessageOf(method, params)].slice(-CONSOLE_MAX);
				return;
			case "Page.javascriptDialogOpening": {
				if (params.type !== "beforeunload")
					this.#noticed(tab, params.type === "alert" ? "alert" : "question", params.message);
				// Leaving a page is what was asked; anything else a page asks gets no yes from here.
				const accept = params.type === "beforeunload" || params.type === "alert";
				this.#cdp?.tell("Page.handleJavaScriptDialog", { accept }, tab.session);
				return;
			}
			case "Page.screencastFrame": {
				this.#cdp?.tell("Page.screencastFrameAck", { sessionId: params.sessionId }, tab.session);
				if (this.#cast?.session !== tab.session) return;
				const jpeg = Buffer.from(params.data, "base64");
				this.#cast.last = jpeg;
				for (const watcher of this.#watchers) watcher.frame(jpeg);
				return;
			}
			case "Inspector.targetCrashed":
				// A crashed page never loads again: gone, and an empty tab in its place when it was the last.
				void this.close(tab.id).catch(() => {});
		}
	}

	/** The tab that `session`, a page's or a frame's in it, belongs to. */
	#tabOf(session: string | undefined): OpenTab | undefined {
		let at = session;
		for (let frame = this.#frames.get(at ?? ""); frame !== undefined; frame = this.#frames.get(at)) at = frame.parent;
		return [...this.#tabs.values()].find((each) => each.session === at);
	}

	/** Remembers what `tab`'s page asked, for the action that led to it and the people watching. */
	#noticed(tab: OpenTab | undefined, kind: Notice["kind"], text: unknown): void {
		if (tab === undefined) return;
		tab.notices = [...tab.notices, { kind, text: String(text).slice(0, 1000) }].slice(-NOTICES_MAX);
		this.#told();
	}

	/**
	 * Has the page of `session` load past its site's service worker while a rule names a path: for a worker Chromium
	 * may ask for a page itself (navigation preload, a static route), which no interception sees and the worker can read.
	 */
	#pastWorkers(session: string): void {
		// The one does nothing without the other.
		this.#cdp?.tell(this.#bypassing ? "Network.enable" : "Network.disable", {}, session);
		this.#cdp?.tell("Network.setBypassServiceWorker", { bypass: this.#bypassing }, session);
	}

	#attached(session: string, target: CdpObject, parent: string | undefined): void {
		const tell = (method: string, params: CdpObject = {}) => this.#cdp?.tell(method, params, session);
		tell("Target.setAutoAttach", attachTo("iframe"));
		tell("Page.enable");
		tell("Page.addScriptToEvaluateOnNewDocument", { source: PICKER_SCRIPT, worldName: "pi-roam-picker" });
		tell("Page.setInterceptFileChooserDialog", { enabled: true });
		if (this.#bypassing) this.#pastWorkers(session);
		if (target.type === "page") {
			if (this.#tabs.size >= TABS_MAX) {
				this.#cdp?.tell("Target.closeTarget", { targetId: target.targetId });
				return;
			}
			tell("Runtime.enable");
			tell("Log.enable");
			tell("Emulation.setDeviceMetricsOverride", { ...VIEWPORT, deviceScaleFactor: 1, mobile: false });
			const tab: OpenTab = {
				id: target.targetId,
				session,
				url: target.url,
				title: target.title,
				loading: false,
				arrived: true,
				since: Date.now(),
				notices: [],
				console: [],
				refused: undefined,
				refs: new Map(),
				names: new Map(),
				waiting: new Set(),
			};
			this.#tabs.set(tab.id, tab);
			// A page another opened (a link to a new tab) comes to the front, as in any browser.
			void this.#showTab(tab).catch(() => {});
		} else if (target.type === "iframe" && parent !== undefined) {
			this.#frames.set(session, { session, parent, frame: target.targetId });
		}
		tell("Runtime.runIfWaitingForDebugger");
	}

	#closed(id: string): void {
		const tab = this.#tabs.get(id);
		if (tab === undefined) return;
		this.#tabs.delete(id);
		this.#wake(tab);
		if (this.#shown === id) {
			this.#shown = undefined;
			const next = [...this.#tabs.values()].at(-1);
			if (next !== undefined) void this.#showTab(next).catch(() => {});
			// A page that closed itself, the last one.
			else void this.#newTab().catch(() => {});
		}
		this.#told();
	}

	/** Lets a page's request go on, or fails it. */
	#paused({ requestId, request, resourceType, frameId }: CdpObject): void {
		const url = String(request.url);
		const refusal = isWeb(url) ? this.#options.judge(url) : INLINE.test(url) ? undefined : notWeb(url);
		if (refusal === undefined) {
			this.#gate?.admit(url);
			this.#cdp?.tell("Fetch.continueRequest", { requestId });
			return;
		}
		const tab = resourceType === "Document" ? this.#tabs.get(frameId) : undefined;
		if (tab !== undefined) tab.refused = refusal;
		this.#cdp?.tell("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
	}
}

/**
 * Attaches to the targets of `type` that open in one, each waiting until it is set up. Workers are left alone: their
 * requests are the browser's to judge, and a service worker that is attached to never ends, so the one that follows it
 * never takes over and the pages of its site wait for it.
 */
function attachTo(type: "page" | "iframe"): CdpObject {
	return { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type }] };
}

/** Addresses that hold their content themselves: nothing leaves the browser for them. */
const INLINE = /^(about|blob|data):/i;

/**
 * Focuses an element for typing, its content selected with `clear` (the caret at its end without); a `<select>` picks
 * the option `text` names instead and answers `true`.
 */
const FOCUS = `function (clear, text) {
	if (this instanceof HTMLSelectElement) {
		const wanted = text.trim();
		const option = [...this.options].find((each) => each.label.trim() === wanted || each.value === wanted);
		if (option === undefined) throw new Error("no such option");
		this.value = option.value;
		this.dispatchEvent(new Event("input", { bubbles: true }));
		this.dispatchEvent(new Event("change", { bubbles: true }));
		return true;
	}
	this.focus();
	if (typeof this.select === "function") {
		if (clear) this.select();
		else try { this.setSelectionRange(this.value.length, this.value.length); } catch {}
	} else if (this.isContentEditable) {
		const selection = getSelection();
		selection.selectAllChildren(this);
		if (!clear) selection.collapseToEnd();
	}
	return false;
}`;

/** A message of a page's console from the event `method` that brought it; a page chooses its text, so it is cut. */
function consoleMessageOf(method: string, params: CdpObject): ConsoleMessage {
	let level: string;
	let text: string;
	if (method === "Log.entryAdded") {
		({ level } = params.entry);
		text = [params.entry.text, params.entry.url].filter(Boolean).join(" ");
	} else if (method === "Runtime.exceptionThrown") {
		level = "error";
		text = params.exceptionDetails.exception?.description ?? params.exceptionDetails.text;
	} else {
		level = params.type === "assert" ? "error" : params.type;
		text = params.args.map((each: CdpObject) => String(each.value ?? each.description ?? each.type)).join(" ");
	}
	const known = CONSOLE_LEVELS.find((each) => each === level) ?? "info";
	return { level: known, text: text.slice(0, 1000) };
}

const CONSOLE_LEVELS = ["debug", "info", "warning", "error"] as const;

function isWeb(url: string): boolean {
	return /^https?:/i.test(url);
}

function answerOf({ id, url, title, notices }: OpenTab): TabAnswer {
	return { tab: id, url, title, notices: [...notices] };
}

/** A quad's area: its corners as Chromium lists them, eight numbers. */
function areaOf(quad: readonly number[]): number {
	let sum = 0;
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4;
		sum += quad[i * 2]! * quad[j * 2 + 1]! - quad[j * 2]! * quad[i * 2 + 1]!;
	}
	return Math.abs(sum) / 2;
}

function centerOfQuad(quad: readonly number[]): { readonly x: number; readonly y: number } {
	return {
		x: (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4,
		y: (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4,
	};
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Whether `tab` waits for a page whose server has not answered yet. */
function isAwaited({ loading, arrived }: OpenTab): boolean {
	return loading && !arrived;
}

/** Waits for `done`, `ms` at most; its answer, `undefined` when the time ran out. */
async function within<T>(done: Promise<T>, ms: number): Promise<T | undefined> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			done,
			new Promise<undefined>((resolve) => {
				timer = setTimeout(() => resolve(undefined), ms);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** Why a Chromium ended by itself, from what it wrote: its sandbox's refusal said with the way out. */
function endedWords(said: string): string {
	if (/no-sandbox|No usable sandbox/i.test(said))
		return "Chromium can't use its sandbox here (see the plugin's README)";
	const last = said.split("\n").at(-1)?.slice(0, 300) ?? "";
	return last === "" ? "Chromium ended" : `Chromium ended: ${last}`;
}

/** The refusal of a call that needs a running browser. */
function closed(): Error {
	return invalid("args", "browser: this browser is stopped: open a tab or navigate to start it", {
		message: messages.message("stoppedNow"),
	});
}

function staleRef(ref: string): Error {
	return invalid("args", `browser: no element ${ref} on this page: inspect it again`, {
		message: messages.message("staleRef", ref),
	});
}

function notActionable(): Error {
	return invalid("args", "browser: the element can't be acted on (gone, hidden, or no such option): inspect again", {
		message: messages.message("notActionable"),
	});
}

function notWeb(url: string): Error {
	return invalid("args", `browser: only http and https pages open here, not ${url.slice(0, 200)}`, {
		message: messages.message("notWeb"),
	});
}
