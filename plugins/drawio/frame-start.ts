// What runs in the editor's page before draw.io's own scripts, so that draw.io lives in an origin without a name. Such a
// page has no storage and loads nothing itself (its CSP lets it connect nowhere, and Pi Roam's server hands no bytes to
// it): each of draw.io's files is asked of the page around it, which posts its bytes (`editor-frame.ts`), and is used
// from a `blob:` address. Pictures in the page keep their address until the observer sees them, so that draw.io reads
// back what it wrote; a script, a picture not in the page yet and a request get the file at once.

/** The key of both messages about a file: the frame's `{ [FILE_KEY]: id, name }`, the page's `{ [FILE_KEY]: id, file? }`. */
export const FILE_KEY = "piRoamFile";

/** The key of the page's message that says which of the diagram's pages the next load shows: `{ [PAGE_KEY]: id }`. */
export const PAGE_KEY = "piRoamPage";

/**
 * The key of the page's message with several of the embed protocol's: draw.io answers them all before anything else
 * happens in its page, so no edit of the person's falls between two.
 */
export const RUN_KEY = "piRoamRun";

/** The key of the page's message with the open file's name, which draw.io's exports are named after. */
export const NAME_KEY = "piRoamName";

/** The key of the page's message that says whether Pi Roam is dark now, and the address's parameter that says it first. */
export const DARK_KEY = "piRoamDark";

/** The stylesheets and scripts of draw.io's page, in its order. */
const STYLES = ["styles/grapheditor.css"];
const SCRIPTS = ["js/bootstrap.js", "js/main.js"];

export const FRAME_START = `(() => {
	for (const name of ["localStorage", "sessionStorage"]) {
		const kept = new Map();
		const storage = {
			get length() { return kept.size; },
			key: (index) => [...kept.keys()][index] ?? null,
			getItem: (key) => kept.get(String(key)) ?? null,
			setItem: (key, value) => void kept.set(String(key), String(value)),
			removeItem: (key) => void kept.delete(String(key)),
			clear: () => kept.clear(),
		};
		Object.defineProperty(window, name, { value: storage });
	}

	// The system's color scheme, to draw.io, is the one Pi Roam shows in.
	const { matchMedia } = window;
	const dark = new EventTarget();
	const isDark = (value) => void Object.assign(dark, { matches: value, media: "(prefers-color-scheme: dark)" });
	isDark(new URLSearchParams(location.search).get("${DARK_KEY}") === "1");
	window.matchMedia = (query) => (query === dark.media ? dark : matchMedia.call(window, query));

	// A window opened empty is of another origin than this page, which can't write into it: none opens, as where the
	// browser blocks it, which draw.io says in its own words.
	const { open: openWindow } = window;
	window.open = (address = "", ...rest) => (String(address) === "" ? null : openWindow.call(window, address, ...rest));

	// While another view of the file shows in its place, the frame is laid out at no size. draw.io would move the diagram
	// to fit that, out of sight once the frame shows again: it is told of no size until then.
	const { ResizeObserver: Observer } = window;
	window.ResizeObserver = class extends Observer {
		constructor(heard) {
			super((entries, observer) => {
				if (document.documentElement.getClientRects().length > 0) heard.call(observer, entries, observer);
			});
		}
	};

	const folder = new URL("./", location.href).href;
	const page = location.pathname;
	/** The name of draw.io's file at address, none for the page itself and any other address. */
	const nameOf = (address) => {
		if (!URL.canParse(address, folder)) return undefined;
		const url = new URL(address, folder);
		return url.href.startsWith(folder) && url.pathname !== page
			? decodeURIComponent(url.pathname.slice(new URL(folder).pathname.length))
			: undefined;
	};
	const waiting = new Map();
	const files = new Map();
	/** The blob: address of file name. */
	const file = (name) => {
		let found = files.get(name);
		if (found === undefined) {
			found = new Promise((resolve, reject) => {
				waiting.set(files.size, { resolve, reject, name });
				parent.postMessage({ ${FILE_KEY}: files.size, name }, "*");
			});
			files.set(name, found);
		}
		return found;
	};
	// Before draw.io's own listener, which never sees these.
	addEventListener("message", (event) => {
		if (event.source !== parent || typeof event.data !== "object" || event.data === null) return;
		if (typeof event.data.${PAGE_KEY} === "string") {
			event.stopImmediatePropagation();
			urlParams["page-id"] = event.data.${PAGE_KEY};
			return;
		}
		if (Array.isArray(event.data.${RUN_KEY})) {
			event.stopImmediatePropagation();
			const { source, origin } = event;
			for (const data of event.data.${RUN_KEY}) dispatchEvent(new MessageEvent("message", { data, source, origin }));
			return;
		}
		if (typeof event.data.${NAME_KEY} === "string") {
			event.stopImmediatePropagation();
			nameFiles(event.data.${NAME_KEY});
			return;
		}
		if (typeof event.data.${DARK_KEY} === "boolean") {
			event.stopImmediatePropagation();
			isDark(event.data.${DARK_KEY});
			dark.dispatchEvent(Object.assign(new Event("change"), { matches: dark.matches }));
			return;
		}
		const asked = waiting.get(event.data.${FILE_KEY});
		if (asked === undefined) return;
		event.stopImmediatePropagation();
		waiting.delete(event.data.${FILE_KEY});
		if (event.data.file instanceof Blob) asked.resolve(URL.createObjectURL(event.data.file));
		else asked.reject(new TypeError("draw.io has no file " + asked.name));
	});

	/** Names what draw.io exports after the file name: it takes an embedded diagram for one without a name. */
	const nameFiles = (name) => {
		const { getBaseFilename } = EditorUi.prototype;
		EditorUi.prototype.getBaseFilename = function (...rest) {
			const file = this.getCurrentFile();
			if (file === null) return getBaseFilename.apply(this, rest);
			file.getTitle = () => name;
			try {
				return getBaseFilename.apply(this, rest);
			} finally {
				delete file.getTitle;
			}
		};
	};

	const { setAttribute } = Element.prototype;
	/** Gives element the file name as its src, or as what attribute says. */
	const load = (element, name, attribute = "src") =>
		void file(name).then(
			(address) => setAttribute.call(element, attribute, address),
			() => element.dispatchEvent(new Event("error")),
		);
	Element.prototype.setAttribute = function (attribute, value) {
		const loads = this instanceof HTMLScriptElement ? "src" : this instanceof HTMLLinkElement ? "href" : undefined;
		const name = attribute === loads ? nameOf(value) : undefined;
		if (name === undefined) setAttribute.call(this, attribute, value);
		else load(this, name, attribute);
	};
	for (const { prototype } of [HTMLScriptElement, HTMLImageElement]) {
		const src = Object.getOwnPropertyDescriptor(prototype, "src");
		Object.defineProperty(prototype, "src", {
			...src,
			set(value) {
				const name = nameOf(value);
				if (name === undefined) src.set.call(this, value);
				else load(this, name);
			},
		});
	}

	const { open, send } = XMLHttpRequest.prototype;
	const requests = new WeakMap();
	XMLHttpRequest.prototype.open = function (method, address, async = true, ...rest) {
		requests.set(this, async && method.toUpperCase() === "GET" ? nameOf(address) : undefined);
		open.call(this, method, address, async, ...rest);
	};
	XMLHttpRequest.prototype.send = function (body) {
		const name = requests.get(this);
		if (name === undefined) return send.call(this, body);
		file(name).then((address) => open.call(this, "GET", address, true), () => {}).then(() => send.call(this));
	};
	const { fetch } = window;
	window.fetch = async (input, init) => {
		const name = typeof input === "string" || input instanceof URL ? nameOf(input) : undefined;
		return fetch(name === undefined ? input : await file(name), init);
	};

	const XLINK = "http://www.w3.org/1999/xlink";
	const IN_STYLE = /url\\((["']?)([^"')]+)\\1\\)/;
	/** Shows element's own pictures, which it names by draw.io's addresses. */
	const show = (element) => {
		if (element instanceof HTMLImageElement) {
			const name = nameOf(element.getAttribute("src") ?? "data:");
			if (name !== undefined) load(element, name);
		} else if (element instanceof SVGImageElement) {
			for (const [space, attribute] of [[null, "href"], [XLINK, "href"]]) {
				const written = element.getAttributeNS(space, attribute);
				const name = written === null ? undefined : nameOf(written);
				if (name === undefined) continue;
				void file(name).then((address) => {
					if (element.getAttributeNS(space, attribute) === written)
						element.setAttributeNS(space, space === null ? attribute : "xlink:href", address);
				}, () => {});
			}
		}
		const written = element.style?.backgroundImage ?? "";
		const name = nameOf(IN_STYLE.exec(written)?.[2] ?? "data:");
		if (name !== undefined) void file(name).then((address) => {
			if (element.style.backgroundImage === written) element.style.backgroundImage = 'url("' + address + '")';
		}, () => {});
	};
	new MutationObserver((changes) => {
		for (const { type, target, addedNodes } of changes) {
			if (type === "attributes") show(target);
			for (const node of addedNodes) {
				if (!(node instanceof Element)) continue;
				show(node);
				for (const inside of node.querySelectorAll("img, image, [style*='url(']")) show(inside);
			}
		}
	}).observe(document, { attributes: true, attributeFilter: ["src", "href", "xlink:href", "style"], childList: true, subtree: true });

	const text = async (name) => (await fetch(await file(name))).text();
	addEventListener("DOMContentLoaded", async () => {
		const styles = document.createElement("style");
		styles.textContent = (await Promise.all(${JSON.stringify(STYLES)}.map(text))).join("\\n");
		document.head.append(styles);
		for (const name of ${JSON.stringify(SCRIPTS)}) {
			await new Promise((resolve, reject) => {
				const script = document.createElement("script");
				script.onload = resolve;
				script.onerror = reject;
				script.src = name;
				document.head.append(script);
			});
		}
		// draw.io starts at the page's load, which may be over by now.
		if (document.readyState === "complete") dispatchEvent(new Event("load"));
	});
})();`;
