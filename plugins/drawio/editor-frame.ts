// The draw.io editor in a frame, spoken to by its JSON embed protocol (https://www.drawio.com/doc/faq/embed-mode):
// messages are JSON strings, and an answer carries the message it answers. Only messages of that very frame are heard. It
// is sandboxed into an origin that has no name (`null`), so a message to it can't name one either.

import { EDITOR_PATH, EDITOR_VERSION } from "./editor-address.ts";
import { DARK_KEY, FILE_KEY, NAME_KEY, PAGE_KEY, RUN_KEY } from "./frame-start.ts";
import type { EditorPort } from "./sync.ts";

/** How long the editor has to answer, in milliseconds. */
const ANSWER_WITHIN = 20_000;

/** The origin a sandboxed frame's messages come from. */
const OPAQUE = "null";

/** What the page around the editor sets in it. */
export type FramePort = {
	/** The next load shows the diagram's page with the id `page`. */
	turnTo(page: string): void;
	/** Shows it dark or light. */
	setDark(dark: boolean): void;
	/** Does what draw.io's own button or menu item `action` does. */
	run(action: "zoomIn" | "zoomOut" | "smartFit"): void;
};

/** What the editor says, as far as it is read here. */
type Said = {
	readonly event?: unknown;
	readonly xml?: unknown;
	readonly data?: unknown;
	readonly error?: unknown;
	readonly message?: unknown;
};

/** A message of the embed protocol: its answer is the event of the same name. */
type Message = { readonly action: string; readonly [key: string]: unknown };

type Waiting = {
	readonly event: string;
	readonly done: (said: Said) => void;
	readonly failed: (error: Error) => void;
};

/**
 * The editor's settings: files stay plain XML that diffs, its own dialogs about saving stay away, and so does what a
 * page without an origin can't do: printing and PDFs draw into a window of their own, the shortcuts are a page.
 */
const CONFIG = {
	compressXml: false,
	override: false,
	hideMenuItems: ["print", "exportPdf", "keyboardShortcuts"],
	passThroughKeys: [{ key: "p", ctrl: true }],
};

/** Listens to the editor in `frame` until the returned function is called. */
export function openEditor(options: {
	readonly frame: HTMLIFrameElement;
	readonly editable: boolean;
	/** The open file's name without its extension. */
	readonly name: string;
	/** The editor is up, at each load of the frame. */
	readonly onReady: (editor: EditorPort & FramePort) => void;
	/** The person changed the diagram: what it is now. */
	readonly onEdit: (xml: string) => void;
	/** What an answer that didn't come says. */
	readonly noAnswer: () => string;
}): () => void {
	const { frame } = options;
	const waiting = new Map<number, Waiting>();
	let asked = 0;
	/** The first and last question asked together: an edit heard between their answers is what they did, no person's. */
	let change: { readonly from: number; readonly to: number } | undefined;
	let changing = false;
	const tell = (message: object) => frame.contentWindow?.postMessage(message, "*");
	const post = (message: object) => frame.contentWindow?.postMessage(JSON.stringify(message), "*");
	const dropAll = () => {
		changing = false;
		for (const { failed } of waiting.values()) failed(new Error(options.noAnswer()));
		waiting.clear();
	};
	/** Awaits the `event` that carries question `id` back. */
	const answerTo = (id: number, event: string) =>
		new Promise<Said>((resolve, reject) => {
			const timer = setTimeout(() => {
				waiting.delete(id);
				reject(new Error(options.noAnswer()));
			}, ANSWER_WITHIN);
			waiting.set(id, {
				event,
				done: (said) => {
					clearTimeout(timer);
					resolve(said);
				},
				failed: (error) => {
					clearTimeout(timer);
					reject(error);
				},
			});
		});
	const ask = (message: Message) => {
		const id = ++asked;
		const answer = answerTo(id, message.action);
		post({ ...message, piRoam: id });
		return answer;
	};
	/** Asks all `messages` in one go. */
	const askTogether = async (...messages: readonly Message[]) => {
		const all = messages.map((message) => ({ ...message, piRoam: ++asked }));
		change = { from: all[0]!.piRoam, to: all.at(-1)!.piRoam };
		const answers = Promise.all(all.map(({ piRoam, action }) => answerTo(piRoam, action)));
		tell({ [RUN_KEY]: all.map((message) => JSON.stringify(message)) });
		return answers;
	};
	const diagram: Message = { action: "export", format: "xml" };
	const loading = (xml: string): Message => {
		return { action: "load", xml, autosave: options.editable ? 1 : 0, noExitBtn: 1, noSaveBtn: 1 };
	};
	const editor: EditorPort & FramePort = {
		load: async (xml) => {
			const [, after] = await askTogether(loading(xml), diagram);
			return textOf(after!.xml);
		},
		apply: async (from, to) => {
			// The editor merges against what it was last given, not what it shows: told that first, `to` is a change of it.
			const merging = [from, to].map((xml): Message => ({ action: "merge", xml }));
			let said = await askTogether(diagram, ...merging, diagram);
			if (said[2]!.error) said = await askTogether(diagram, loading(to), diagram);
			return { before: textOf(said[0]!.xml), after: textOf(said.at(-1)!.xml) };
		},
		svg: async () => {
			const data = textOf((await ask({ action: "export", format: "xmlsvg" })).data);
			const packed = /^data:image\/svg\+xml;base64,(.+)$/s.exec(data)?.[1];
			if (packed === undefined) throw new Error(options.noAnswer());
			return new TextDecoder().decode(Uint8Array.from(atob(packed), (char) => char.charCodeAt(0)));
		},
		saved: () => void post({ action: "status", modified: false }),
		turnTo: (page) => void tell({ [PAGE_KEY]: page }),
		setDark: (dark) => void tell({ [DARK_KEY]: dark }),
		run: (actionName) => void post({ action: "invokeAction", actionName }),
	};
	/** The load a `load` event answers: it is the one event that doesn't carry its message. */
	const firstLoad = () => [...waiting].find(([, { event }]) => event === "load")?.[0];
	const heard = (event: MessageEvent) => {
		if (event.source !== frame.contentWindow || event.origin !== OPAQUE) return;
		if (typeof event.data !== "string") return void handFile(frame, event.data);
		let said: Said;
		try {
			said = JSON.parse(event.data) as Said;
		} catch {
			return;
		}
		if (typeof said !== "object" || said === null) return;
		if (said.event === "configure") return post({ action: "configure", config: CONFIG });
		if (said.event === "init") {
			dropAll();
			tell({ [NAME_KEY]: options.name });
			return options.onReady(editor);
		}
		if ((said.event === "autosave" || said.event === "save") && typeof said.xml === "string")
			return changing ? undefined : options.onEdit(said.xml);
		const id = idOf(said) ?? (said.event === "load" ? firstLoad() : undefined);
		const answered = id === undefined ? undefined : waiting.get(id);
		if (id === undefined || answered === undefined || answered.event !== said.event) return;
		waiting.delete(id);
		if (id === change?.from) changing = true;
		if (id === change?.to) changing = false;
		answered.done(said);
	};
	window.addEventListener("message", heard);
	return () => {
		window.removeEventListener("message", heard);
		dropAll();
	};
}

/** Posts the file of draw.io's that `asked` names into `frame`, or that there is none (`frame-start.ts`). */
async function handFile(frame: HTMLIFrameElement, asked: unknown): Promise<void> {
	const { [FILE_KEY]: id, name } = (asked ?? {}) as { readonly [FILE_KEY]?: unknown; readonly name?: unknown };
	if (typeof id !== "number" || typeof name !== "string") return;
	const file = await editorFile(name).catch(() => undefined);
	frame.contentWindow?.postMessage({ [FILE_KEY]: id, file }, "*");
}

/** File `name` of draw.io's, never one outside its folder. */
async function editorFile(name: string): Promise<Blob | undefined> {
	const segments = name.split("/");
	if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) return undefined;
	const path = segments.map(encodeURIComponent).join("/");
	const response = await fetch(`${EDITOR_PATH}/${EDITOR_VERSION}/${path}`);
	return response.ok ? await response.blob() : undefined;
}

function textOf(value: unknown): string {
	if (typeof value !== "string") throw new Error("drawio: the editor answered no diagram");
	return value;
}

/** The id of the message `said` answers. */
function idOf(said: Said): number | undefined {
	const id = (said.message as { readonly piRoam?: unknown } | null | undefined)?.piRoam;
	return typeof id === "number" ? id : undefined;
}
