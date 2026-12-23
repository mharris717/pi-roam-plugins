// The draw.io editor in a frame, spoken to by its JSON embed protocol (https://www.drawio.com/doc/faq/embed-mode):
// messages are JSON strings, and an answer carries the message it answers. Only messages of that very frame, from the
// editor's own origin, are heard, and diagrams are only ever posted to that origin.

import type { EditorPort } from "./sync.ts";

/** How long the editor has to answer, in milliseconds. */
const ANSWER_WITHIN = 20_000;

/** What the editor says, as far as it is read here. */
type Said = {
	readonly event?: unknown;
	readonly xml?: unknown;
	readonly data?: unknown;
	readonly error?: unknown;
	readonly message?: unknown;
};

type Waiting = {
	readonly event: string;
	readonly done: (said: Said) => void;
	readonly failed: (error: Error) => void;
};

/** The editor's settings: files stay plain XML that diffs, and its own dialogs about saving stay away. */
const CONFIG = { compressXml: false, override: false };

/** Listens to the editor in `frame` until the returned function is called. */
export function openEditor(options: {
	readonly frame: HTMLIFrameElement;
	readonly origin: string;
	readonly editable: boolean;
	/** The editor is up, at each load of the frame. */
	readonly onReady: (editor: EditorPort) => void;
	/** The person changed the diagram: what it is now. */
	readonly onEdit: (xml: string) => void;
	/** What an answer that didn't come says. */
	readonly noAnswer: () => string;
}): () => void {
	const { frame, origin } = options;
	const waiting = new Map<number, Waiting>();
	let asked = 0;
	const post = (message: object) => frame.contentWindow?.postMessage(JSON.stringify(message), origin);
	const dropAll = () => {
		for (const { failed } of waiting.values()) failed(new Error(options.noAnswer()));
		waiting.clear();
	};
	/** Posts `message`; answers the `event` that carries it back. */
	const ask = (message: object, event: string) =>
		new Promise<Said>((resolve, reject) => {
			const id = ++asked;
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
			post({ ...message, piRoam: id });
		});
	const diagram = async () => textOf((await ask({ action: "export", format: "xml" }, "export")).xml);
	const load = async (xml: string) => {
		const autosave = options.editable ? 1 : 0;
		await ask({ action: "load", xml, autosave, noExitBtn: 1, noSaveBtn: 1 }, "load");
		return diagram();
	};
	const editor: EditorPort = {
		load,
		apply: async (from, to) => {
			// The editor merges against what it was last given, not what it shows: told that first, `to` is a change of it.
			const [before, , merged] = await Promise.all([
				diagram(),
				ask({ action: "merge", xml: from }, "merge"),
				ask({ action: "merge", xml: to }, "merge"),
			]);
			return { before, after: merged.error ? await load(to) : await diagram() };
		},
		svg: async () => {
			const data = textOf((await ask({ action: "export", format: "xmlsvg" }, "export")).data);
			const packed = /^data:image\/svg\+xml;base64,(.+)$/s.exec(data)?.[1];
			if (packed === undefined) throw new Error(options.noAnswer());
			return new TextDecoder().decode(Uint8Array.from(atob(packed), (char) => char.charCodeAt(0)));
		},
		saved: () => void post({ action: "status", modified: false }),
	};
	/** The load a `load` event answers: it is the one event that doesn't carry its message. */
	const firstLoad = () => [...waiting].find(([, { event }]) => event === "load")?.[0];
	const heard = (event: MessageEvent) => {
		if (event.source !== frame.contentWindow || event.origin !== origin || typeof event.data !== "string") return;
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
			return options.onReady(editor);
		}
		if ((said.event === "autosave" || said.event === "save") && typeof said.xml === "string")
			return options.onEdit(said.xml);
		const id = idOf(said) ?? (said.event === "load" ? firstLoad() : undefined);
		const answered = id === undefined ? undefined : waiting.get(id);
		if (id === undefined || answered === undefined || answered.event !== said.event) return;
		waiting.delete(id);
		answered.done(said);
	};
	window.addEventListener("message", heard);
	return () => {
		window.removeEventListener("message", heard);
		dropAll();
	};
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
