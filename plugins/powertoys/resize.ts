// Responsive height clamping, browser-storage persistence, and DOM thumb-dragger attachment
// for Pi Roam `[data-composer-field]` elements, modelled on `rcarmo/piclaw` (`compose-box.ts` & `chat.css`).

import { powertoysPlugin } from "./plugin.ts";

export const COMPOSER_HEIGHT_STORAGE_KEY = powertoysPlugin.id("composer-height");
export const COMPOSER_MIN_HEIGHT_MOBILE = 52;
export const COMPOSER_MIN_HEIGHT_DESKTOP = 68;
export const COMPOSER_MAX_HEIGHT_CAP = 520;
const KEYBOARD_STEP_PX = 24;

export interface ViewportSize {
	readonly width: number;
	readonly height: number;
}

function currentViewport(): ViewportSize {
	if (typeof window === "undefined") return { width: 1280, height: 900 };
	return {
		width: window.innerWidth > 0 ? window.innerWidth : 1280,
		height: window.innerHeight > 0 ? window.innerHeight : 900,
	};
}

export function composerMinHeight(viewport: ViewportSize = currentViewport()): number {
	return viewport.width >= 1024 ? COMPOSER_MIN_HEIGHT_DESKTOP : COMPOSER_MIN_HEIGHT_MOBILE;
}

export function composerMaxHeight(viewport: ViewportSize = currentViewport()): number {
	return Math.max(composerMinHeight(viewport), Math.min(Math.floor(viewport.height * 0.5), COMPOSER_MAX_HEIGHT_CAP));
}

/** Clamps a requested composer height in CSS pixels to the active viewport bounds. */
export function clampComposerHeight(height: number, viewport: ViewportSize = currentViewport()): number {
	const min = composerMinHeight(viewport);
	const max = composerMaxHeight(viewport);
	if (!Number.isFinite(height)) return min;
	return Math.min(Math.max(Math.round(height), min), max);
}

function safeStorage(): Storage | undefined {
	try {
		return localStorage;
	} catch {
		return undefined;
	}
}

export function readStoredComposerHeight(
	storage: Pick<Storage, "getItem"> | undefined = safeStorage(),
	viewport?: ViewportSize,
): number | null {
	const raw = storage?.getItem(COMPOSER_HEIGHT_STORAGE_KEY);
	if (!raw) return null;
	const parsed = Number.parseInt(raw, 10);
	return Number.isFinite(parsed) ? clampComposerHeight(parsed, viewport) : null;
}

export function writeStoredComposerHeight(
	height: number | null,
	storage: Pick<Storage, "setItem" | "removeItem"> | undefined = safeStorage(),
): void {
	try {
		if (height === null) storage?.removeItem(COMPOSER_HEIGHT_STORAGE_KEY);
		else storage?.setItem(COMPOSER_HEIGHT_STORAGE_KEY, String(Math.round(height)));
	} catch {
		// Ignore sandboxed or full storage.
	}
}

export function applyHeightToField(field: HTMLElement, height: number | null): void {
	const handle = field.querySelector<HTMLElement>("[data-powertoys-composer-handle]");
	if (height === null) {
		delete field.dataset.powertoysResized;
		field.style.removeProperty("--powertoys-composer-height");
		handle?.removeAttribute("aria-valuenow");
		return;
	}
	const clamped = clampComposerHeight(height);
	field.dataset.powertoysResized = "";
	field.style.setProperty("--powertoys-composer-height", `${clamped}px`);
	if (handle !== null) {
		handle.setAttribute("aria-valuemin", String(composerMinHeight()));
		handle.setAttribute("aria-valuemax", String(composerMaxHeight()));
		handle.setAttribute("aria-valuenow", String(clamped));
	}
}

function measuredPromptHeight(field: HTMLElement, fallback: number): number {
	const scroller = field.querySelector<HTMLElement>(":scope > :has([data-message])");
	const prompt = field.querySelector<HTMLElement>("[data-message]");
	const rectHeight = scroller?.getBoundingClientRect().height ?? prompt?.getBoundingClientRect().height ?? 0;
	return rectHeight > 0 ? rectHeight : fallback;
}

export interface HandleLabels {
	readonly label: string;
	readonly hint: string;
}

/**
 * Observes `root` for Pi Roam `[data-composer-field]` elements, attaches the `piclaw`-style
 * top thumb dragger, syncs manual height across composers and tabs, and tears everything down cleanly on abort.
 */
export function mountComposerResizeController(root: ParentNode, labels: HandleLabels): () => void {
	const abort = new AbortController();
	const { signal } = abort;
	const trackedFields = new Set<HTMLElement>();
	let manualHeight = readStoredComposerHeight();
	let activeCleanup: (() => void) | null = null;

	const syncAll = (height: number | null) => {
		for (const field of trackedFields) {
			if (!field.isConnected) {
				trackedFields.delete(field);
				continue;
			}
			applyHeightToField(field, height);
		}
	};

	const setHeightAndPersist = (next: number | null) => {
		manualHeight = next === null ? null : clampComposerHeight(next);
		writeStoredComposerHeight(manualHeight);
		syncAll(manualHeight);
	};

	const attachField = (field: HTMLElement) => {
		if (trackedFields.has(field)) {
			const existing = field.querySelector<HTMLElement>("[data-powertoys-composer-handle]");
			if (existing !== null) {
				existing.setAttribute("aria-label", labels.label);
				existing.title = labels.hint;
			}
			applyHeightToField(field, manualHeight);
			return;
		}
		trackedFields.add(field);

		const handle = document.createElement("div");
		handle.dataset.powertoysComposerHandle = "";
		handle.setAttribute("role", "separator");
		handle.setAttribute("aria-orientation", "horizontal");
		handle.setAttribute("aria-label", labels.label);
		handle.setAttribute("aria-valuemin", String(composerMinHeight()));
		handle.setAttribute("aria-valuemax", String(composerMaxHeight()));
		handle.title = labels.hint;
		handle.tabIndex = 0;

		const startDrag = (startY: number) => {
			activeCleanup?.();
			const startHeight = manualHeight ?? measuredPromptHeight(field, composerMinHeight());
			let latestHeight = clampComposerHeight(startHeight);
			handle.dataset.dragging = "";
			document.body.style.cursor = "row-resize";
			document.body.style.userSelect = "none";

			const update = (clientY: number) => {
				latestHeight = clampComposerHeight(startHeight + (startY - clientY));
				manualHeight = latestHeight;
				syncAll(latestHeight);
			};

			const onMouseMove = (moveEvent: MouseEvent) => {
				update(moveEvent.clientY);
			};

			const onTouchMove = (moveEvent: TouchEvent) => {
				const touch = moveEvent.touches[0];
				if (!touch) return;
				moveEvent.preventDefault();
				update(touch.clientY);
			};

			const finish = () => {
				delete handle.dataset.dragging;
				document.body.style.removeProperty("cursor");
				document.body.style.removeProperty("user-select");
				document.removeEventListener("mousemove", onMouseMove);
				document.removeEventListener("mouseup", finish);
				document.removeEventListener("touchmove", onTouchMove);
				document.removeEventListener("touchend", finish);
				document.removeEventListener("touchcancel", finish);
				activeCleanup = null;
				writeStoredComposerHeight(latestHeight);
			};

			activeCleanup = finish;
			document.addEventListener("mousemove", onMouseMove);
			document.addEventListener("mouseup", finish);
			document.addEventListener("touchmove", onTouchMove, { passive: false });
			document.addEventListener("touchend", finish);
			document.addEventListener("touchcancel", finish);
		};

		handle.addEventListener(
			"pointerdown",
			(event) => {
				// Prevent Elanor InputGroup's touch-press scale from triggering on the resize thumb.
				event.stopPropagation();
			},
			{ signal },
		);

		handle.addEventListener(
			"mousedown",
			(event) => {
				if (event.button !== 0) return;
				event.preventDefault();
				event.stopPropagation();
				startDrag(event.clientY);
			},
			{ signal },
		);

		handle.addEventListener(
			"touchstart",
			(event) => {
				const touch = event.touches[0];
				if (!touch) return;
				event.preventDefault();
				event.stopPropagation();
				startDrag(touch.clientY);
			},
			{ passive: false, signal },
		);

		handle.addEventListener(
			"dblclick",
			(event) => {
				event.preventDefault();
				event.stopPropagation();
				setHeightAndPersist(null);
			},
			{ signal },
		);

		handle.addEventListener(
			"keydown",
			(event) => {
				if (event.key === "ArrowUp") {
					event.preventDefault();
					const base = manualHeight ?? measuredPromptHeight(field, composerMinHeight());
					setHeightAndPersist(base + KEYBOARD_STEP_PX);
				} else if (event.key === "ArrowDown") {
					event.preventDefault();
					const base = manualHeight ?? measuredPromptHeight(field, composerMinHeight());
					setHeightAndPersist(base - KEYBOARD_STEP_PX);
				} else if (
					event.key === "Home" ||
					event.key === "Backspace" ||
					event.key === "Delete" ||
					event.key === "0"
				) {
					event.preventDefault();
					setHeightAndPersist(null);
				}
			},
			{ signal },
		);

		field.append(handle);
		applyHeightToField(field, manualHeight);
	};

	const scan = (node: ParentNode) => {
		if (node instanceof HTMLElement && node.hasAttribute("data-composer-field")) {
			attachField(node);
		}
		for (const found of node.querySelectorAll<HTMLElement>("[data-composer-field]")) {
			attachField(found);
		}
	};

	scan(root);

	const observer = new MutationObserver((records) => {
		for (const record of records) {
			for (const added of record.addedNodes) {
				if (added instanceof HTMLElement) scan(added);
			}
		}
	});
	observer.observe(root, { childList: true, subtree: true });

	const onWindowResize = () => {
		if (manualHeight !== null) {
			manualHeight = clampComposerHeight(manualHeight);
			writeStoredComposerHeight(manualHeight);
			syncAll(manualHeight);
		}
	};

	const onStorage = (event: StorageEvent) => {
		if (event.key !== COMPOSER_HEIGHT_STORAGE_KEY && event.key !== null) return;
		manualHeight = readStoredComposerHeight();
		syncAll(manualHeight);
	};

	window.addEventListener("resize", onWindowResize, { signal });
	window.addEventListener("storage", onStorage, { signal });

	return () => {
		activeCleanup?.();
		observer.disconnect();
		abort.abort();
		for (const field of trackedFields) {
			field.querySelector("[data-powertoys-composer-handle]")?.remove();
			applyHeightToField(field, null);
		}
		trackedFields.clear();
	};
}
