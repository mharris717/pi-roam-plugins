// Select lists in a managed browser. Chromium draws an open list in a window of its own, which no picture of the page
// has: a person would press a list and see nothing. This script, run in each page in a world of its own, has Chromium
// draw a list inside the page (`appearance: base-select`) from the press that opens it until it closes, in the size it
// had; the rest of the time the page keeps its own look.

/** Marks the list that is open. */
const MARK = "data-pi-roam-picker";

function picker(mark: string): void {
	if (!CSS.supports("appearance", "base-select")) return;
	const sheet = new CSSStyleSheet();
	const open = (list: HTMLSelectElement) => {
		if (list.multiple || list.size > 1 || list.disabled || list.hasAttribute(mark)) return;
		const { width, height, color, backgroundColor, font } = getComputedStyle(list);
		const box = list.getBoundingClientRect();
		if (width === "auto" || height === "auto") return;
		const own = `select[${mark}]`;
		sheet.replaceSync(`
			${own}, ${own}::picker(select) { appearance: base-select !important; }
			${own} { box-sizing: border-box !important; inline-size: ${box.width}px !important;
				block-size: ${box.height}px !important; min-block-size: 0 !important; }
			${own}::picker(select) { color: ${color}; background: ${/, 0\)$/.test(backgroundColor) ? "Canvas" : backgroundColor};
				font: ${font}; max-block-size: 60vh; overflow: auto; }`);
		const root = list.getRootNode() as Document | ShadowRoot;
		if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets.push(sheet);
		list.setAttribute(mark, "");
		// It opens as the press ends its way through the page; one the page kept shut is let go.
		const until = performance.now() + 500;
		let opened = false;
		const look = () => {
			const isOpen = list.matches(":open");
			opened ||= isOpen;
			if (isOpen || (!opened && performance.now() < until)) requestAnimationFrame(look);
			else {
				list.removeAttribute(mark);
				root.adoptedStyleSheets = root.adoptedStyleSheets.filter((each) => each !== sheet);
			}
		};
		requestAnimationFrame(look);
	};
	const listOf = (event: Event) => event.composedPath().find((each) => each instanceof HTMLSelectElement);
	addEventListener(
		"mousedown",
		(event) => {
			const list = listOf(event);
			if (event.button === 0 && list !== undefined) open(list);
		},
		true,
	);
	addEventListener(
		"keydown",
		(event) => {
			const list = listOf(event);
			if (list !== undefined && (event.key === " " || (event.altKey && event.key === "ArrowDown"))) open(list);
		},
		true,
	);
}

/** The script, as Chromium takes it. */
export const PICKER_SCRIPT = `(${picker})(${JSON.stringify(MARK)})`;
