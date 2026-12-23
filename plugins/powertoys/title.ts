// Computes and synchronises contextual `document.title` (`<session name> - <pane>`, modal headings, and non-session views)
// from Pi Roam's live session workspace hold, pane-layout focus attributes, and navigation state.

export type SessionTurnStatus = "idle" | "working" | "needs-you" | "failed" | string;

export interface SessionTitleFacts {
	readonly name: string;
	readonly place?: string | undefined;
	readonly status?: SessionTurnStatus | undefined;
}

export interface TitleFallbacks {
	readonly appTitle?: string | undefined;
	readonly defaultPane?: string | undefined;
	readonly inbox?: string | undefined;
	readonly newSession?: string | undefined;
}

const STATUS_PREFIX: Readonly<Record<string, string>> = {
	working: "⟳ ",
	"needs-you": "● ",
	failed: "! ",
};

function cleanText(value: string | null | undefined): string {
	return (value ?? "").replace(/\s+/g, " ").trim();
}

/** Reads the currently focused pane's title from desktop `PaneLayout` or narrow `SessionStrip`. */
export function readFocusedPaneTitle(root: ParentNode): string | undefined {
	const desktopFocused = cleanText(
		root.querySelector<HTMLElement>("[data-focused] [data-active] [data-pane-title]")?.textContent,
	);
	if (desktopFocused !== "") return desktopFocused;

	const desktopActive = cleanText(root.querySelector<HTMLElement>("[data-active] [data-pane-title]")?.textContent);
	if (desktopActive !== "") return desktopActive;

	const phoneStripTab = root.querySelector<HTMLElement>("[data-coding-strip] [data-active] > [title]");
	const phoneTitle = cleanText(phoneStripTab?.getAttribute("title") ?? phoneStripTab?.textContent);
	if (phoneTitle !== "") return phoneTitle;

	return undefined;
}

/** Reads an open modal dialog's active section or heading title, if any. */
export function readModalTitle(root: ParentNode): string | undefined {
	const dialog = root.querySelector<HTMLElement>('[role="dialog"]');
	if (dialog === null) return undefined;
	const headings = [...dialog.querySelectorAll<HTMLElement>("h1, h2, h3")];
	const sectionHeading = cleanText(headings.at(-1)?.textContent);
	return sectionHeading !== "" ? sectionHeading : undefined;
}

/** Reads the active non-session screen title (Settings, Inbox, Start screen, Plugins, or Thing/Workspace view). */
export function readScreenTitle(root: ParentNode, fallbacks?: TitleFallbacks): string | undefined {
	const appTitle = cleanText(fallbacks?.appTitle);
	const barTitle = cleanText(root.querySelector<HTMLElement>("[data-title-bar-title] h1")?.textContent);
	const barSub = cleanText(root.querySelector<HTMLElement>("[data-title-bar-subtitle]")?.textContent);
	if (barTitle !== "") return barSub !== "" ? `${barTitle} · ${barSub}` : barTitle;

	if (root.querySelector("[data-coding-inbox]") !== null) {
		const inboxLabel = cleanText(root.querySelector<HTMLElement>("[data-coding-inbox]")?.getAttribute("aria-label"));
		return inboxLabel !== "" ? inboxLabel : (fallbacks?.inbox ?? "Inbox");
	}

	if (root.querySelector("[data-coding-start-composer]") !== null) {
		const baseNew = fallbacks?.newSession ?? "New session";
		const where = cleanText(root.querySelector<HTMLElement>("[data-coding-where]")?.textContent);
		return where !== "" ? `${baseNew} · ${where}` : baseNew;
	}

	const sessionHeader = cleanText(root.querySelector<HTMLElement>("[data-coding-session-header] h2")?.textContent);
	if (sessionHeader !== "") return sessionHeader;

	const mainHeading = cleanText(
		root.querySelector<HTMLElement>(
			"main h1:not([data-note] *, [role='dialog'] *), main h2:not([data-note] *, [role='dialog'] *)",
		)?.textContent,
	);
	if (mainHeading !== "" && (appTitle === "" || mainHeading.toLowerCase() !== appTitle.toLowerCase())) {
		return mainHeading;
	}

	return undefined;
}

/** Formats the full `document.title` string from live session facts and DOM pane/screen focus. */
export function formatFocusDocumentTitle(
	root: ParentNode,
	sessionFacts?: SessionTitleFacts | undefined,
	fallbackOrOptions: string | TitleFallbacks = "",
): string {
	const opts: TitleFallbacks =
		typeof fallbackOrOptions === "string" ? { appTitle: fallbackOrOptions } : fallbackOrOptions;
	const appTitle = cleanText(opts.appTitle);
	const joinWithApp = (head: string) => (appTitle !== "" ? `${head} - ${appTitle}` : head);

	const modal = readModalTitle(root);
	const pane = readFocusedPaneTitle(root);

	const domSessionEl = root.querySelector<HTMLElement>("[data-coding-session]");
	const domStatus = cleanText(root.querySelector<HTMLElement>("[data-coding-title-mark]")?.dataset.codingTitleMark);
	const domSessionName =
		cleanText(root.querySelector<HTMLElement>("[data-coding-session-header] h2")?.textContent) ||
		cleanText(root.querySelector<HTMLElement>('[data-coding-title="session"]')?.textContent);

	const sessionName = cleanText(sessionFacts?.name) || domSessionName;
	const inSession = sessionName !== "" || domSessionEl !== null;

	if (inSession && sessionName !== "") {
		const statusKey = sessionFacts?.status ?? domStatus;
		const prefix = STATUS_PREFIX[statusKey] ?? "";
		const effectivePane = pane ?? opts.defaultPane ?? "Chat";
		const place = cleanText(sessionFacts?.place);
		const core =
			place !== ""
				? `${prefix}${sessionName} - ${effectivePane} · ${place}`
				: `${prefix}${sessionName} - ${effectivePane}`;
		return modal !== undefined ? `${modal} - ${core}` : core;
	}

	if (modal !== undefined) {
		const screen = readScreenTitle(root, opts);
		return screen !== undefined && screen !== modal ? `${modal} - ${screen}` : joinWithApp(modal);
	}

	const screen = readScreenTitle(root, opts);
	if (screen !== undefined) {
		if (pane !== undefined && pane !== screen) return `${screen} - ${pane}`;
		return joinWithApp(screen);
	}

	if (pane !== undefined) return joinWithApp(pane);
	return appTitle;
}

/** Finds the currently mounted `[data-coding-session]` session ID on the page, if any. */
export function readMountedSessionId(root: ParentNode): string | undefined {
	const id = root.querySelector<HTMLElement>("[data-coding-session]")?.dataset.codingSession?.trim();
	return id ? id : undefined;
}
