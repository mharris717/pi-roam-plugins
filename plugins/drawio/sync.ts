// A diagram file and the editor showing it, kept the same both ways: what a person draws lands in the file, and what an
// agent (or anyone) writes to the file shows in the editor, also while the person draws. No React and no network here:
// the file and the editor come as ports.
//
// Everything is a three-way merge (`merge.ts`). `shown` is the diagram as the editor spelled it before the person's
// unsaved edits, `pending` as it spells it now: the difference is what the person did, put onto the file as it is now.
// So the editor's own spelling (it rewrites what it loads) never counts as an edit, and opening a file never writes it.

import { type DiagramFile, readDiagram, same, withDiagram, writeDiagram } from "./diagram.ts";
import { mergeDiagrams } from "./merge.ts";
import type { XmlElement } from "./xml.ts";

/**
 * The file: what tells one writing of it from another (none: it is gone), its text, and what lands a text whole, once.
 * That is asked for ahead, so that little time passes between the last look at the file and the landing.
 */
export type FilePort = {
	stamp(): Promise<string | undefined>;
	read(): Promise<string>;
	writer(): Promise<(text: string) => Promise<void>>;
};

/** The editor, answering its diagram as it spells it. */
export type EditorPort = {
	/** Shows `xml`, whatever it showed before; answers it with nothing drawn in between, as `apply` does. */
	load(xml: string): Promise<string>;
	/**
	 * Turns `from` into `to` around the person's selection and undo; `before` is what it showed just before, `after` just
	 * after. Nothing the person draws falls between the two, and the change itself is not told as an edit of theirs.
	 */
	apply(from: string, to: string): Promise<{ readonly before: string; readonly after: string }>;
	/** Its diagram drawn as an SVG that holds it. */
	svg(): Promise<string>;
	/** Everything it shows is in the file: it needn't warn a person who leaves. */
	saved(): void;
};

/** How the two stand. `plain`: an SVG without a diagram; `broken`: the file can't be read as one (`why`). */
export type SyncState =
	| { readonly kind: "loading" | "saved" | "saving" | "gone" | "plain" }
	| { readonly kind: "broken" | "failed"; readonly why: string };

/** A page of a diagram. */
export type DiagramPage = { readonly id: string; readonly name: string };

/** How long after an edit it is saved, in milliseconds: a drag is one save. */
export const SAVE_AFTER = 300;

/** How often the file is looked at while it shows, in milliseconds. */
export const LOOK_EVERY = 2000;

/** One file and its editor (see the file's head). */
export class DiagramSync {
	readonly #file: FilePort;
	readonly #editable: boolean;
	readonly #blank: DiagramFile["kind"];
	readonly #onState: (state: SyncState) => void;
	#editor: EditorPort | undefined;
	/** The file as last read or written, and the stamp that reading had. */
	#theirs: DiagramFile | undefined;
	#text = "";
	#stamp: string | undefined;
	/** What of the file the editor holds: another `#theirs` is still to be shown. */
	#held: XmlElement | undefined;
	#shown: XmlElement | undefined;
	#pending: XmlElement | undefined;
	/** `#pending` as the editor spells it, where that was made here: what `#shown` is once it is saved. */
	#spelled: XmlElement | undefined;
	/** Edits as they came, not parsed yet: the last one counts. */
	#edited: string | undefined;
	#busy: Promise<void> | undefined;
	#again = false;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#closed = false;

	constructor(options: {
		readonly file: FilePort;
		readonly editable: boolean;
		/** What an empty file becomes. */
		readonly blank?: DiagramFile["kind"];
		readonly onState: (state: SyncState) => void;
	}) {
		this.#file = options.file;
		this.#editable = options.editable;
		this.#blank = options.blank ?? "xml";
		this.#onState = options.onState;
	}

	/** The diagram's pages as the file has them, none while it can't be read. */
	get pages(): readonly DiagramPage[] {
		return (this.#theirs?.root.children ?? []).flatMap((child) =>
			child.name === "diagram"
				? [{ id: child.attributes.get("id") ?? "", name: child.attributes.get("name") ?? "" }]
				: [],
		);
	}

	/** The editor is up (again: a frame moved in the page loads anew): it gets the diagram with every unsaved edit. */
	attach(editor: EditorPort): void {
		this.#editor = editor;
		this.#held = undefined;
		void this.look();
	}

	/** The person changed the diagram: `xml` is what the editor holds now. */
	edited(xml: string): void {
		if (!this.#editable || this.#closed || this.#held === undefined) return;
		this.#edited = xml;
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.look(), SAVE_AFTER);
	}

	/** Brings file and editor together now; asked while that is under way, once more after it. */
	look(): Promise<void> {
		this.#again = true;
		this.#busy ??= this.#run().finally(() => {
			this.#busy = undefined;
		});
		return this.#busy;
	}

	/** Ends it, landing what isn't saved yet; the editor may be gone already. */
	async close(): Promise<void> {
		if (this.#closed) return this.#busy;
		this.#closed = true;
		clearTimeout(this.#timer);
		await this.#busy;
		if (this.#edited === undefined && this.#pending === undefined) return;
		this.#editor = undefined;
		await this.look();
	}

	async #run(): Promise<void> {
		while (this.#again) {
			this.#again = false;
			try {
				await this.#step();
			} catch (error) {
				if (this.#again) continue;
				this.#say({ kind: "failed", why: error instanceof Error ? error.message : String(error) });
				return;
			}
		}
	}

	#say(state: SyncState): void {
		if (!this.#closed) this.#onState(state);
	}

	#saved(): void {
		if (this.#edited === undefined) this.#editor?.saved();
		this.#say({ kind: "saved" });
	}

	async #step(): Promise<void> {
		if (!(await this.#readFile())) return;
		const theirs = this.#theirs!;
		if (this.#edited !== undefined) {
			const xml = this.#edited;
			this.#edited = undefined;
			this.#pending = (await readDiagram(xml))?.root ?? this.#pending;
			this.#spelled = undefined;
		}
		let target =
			this.#pending === undefined || this.#shown === undefined
				? theirs.root
				: mergeDiagrams(this.#shown, this.#pending, theirs.root);
		const editor = this.#editor;
		if (editor !== undefined && (this.#held === undefined || !same(this.#held, theirs.root)))
			target = await this.#show(editor, target);
		if (same(target, theirs.root)) {
			this.#pending = undefined;
			// Where nothing shows yet there is nothing to call saved.
			if (this.#held !== undefined) this.#saved();
			return;
		}
		if (!this.#editable) return;
		this.#say({ kind: "saving" });
		const text = await this.#textOf(theirs, target, editor);
		const land = await this.#file.writer();
		// Written meanwhile by someone else: their text is merged first.
		if ((await this.#file.stamp()) !== this.#stamp) {
			this.#again = true;
			return;
		}
		await land(text);
		const written = (await readDiagram(text))!;
		this.#theirs = written;
		this.#text = text;
		// Read anew at the next look: someone may have written since. What they wrote between the check and the landing is
		// lost, though: Pi Roam's files have no write that asks whether the file is still the one read.
		this.#stamp = undefined;
		if (this.#editor === editor && this.#held !== undefined) this.#held = written.root;
		this.#shown = this.#spelled ?? this.#pending ?? this.#shown;
		this.#spelled = undefined;
		this.#pending = undefined;
		this.#saved();
	}

	/** Reads the file if it changed; whether it holds a diagram to go on with. Never writes over one that doesn't. */
	async #readFile(): Promise<boolean> {
		const stamp = await this.#file.stamp();
		if (stamp === undefined) {
			this.#stamp = undefined;
			this.#theirs = undefined;
			this.#say({ kind: "gone" });
			return false;
		}
		if (stamp === this.#stamp) return this.#theirs !== undefined;
		const text = await this.#file.read();
		if (this.#theirs === undefined || text !== this.#text) {
			try {
				this.#theirs = await readDiagram(text, this.#blank);
			} catch (error) {
				// Half-written, or an agent's slip: said, and read again once it is written again.
				this.#theirs = undefined;
				this.#stamp = stamp;
				this.#say({ kind: "broken", why: error instanceof Error ? error.message : String(error) });
				return false;
			}
			this.#text = text;
			if (this.#theirs === undefined) this.#say({ kind: "plain" });
		}
		this.#stamp = stamp;
		return this.#theirs !== undefined;
	}

	/** Shows `target` in the editor; answers it with what the person drew in that very moment. */
	async #show(editor: EditorPort, target: XmlElement): Promise<XmlElement> {
		const theirs = this.#theirs!.root;
		const from = this.#pending ?? this.#shown;
		let after: string;
		if (this.#held === undefined || from === undefined) {
			after = await editor.load(writeDiagram(target));
		} else {
			const applied = await editor.apply(writeDiagram(from), writeDiagram(target));
			after = applied.after;
			// `before` has every edit told until now; one told from here on was made in what the editor shows now.
			this.#edited = undefined;
			const before = (await readDiagram(applied.before))!.root;
			target = mergeDiagrams(from, before, target);
		}
		// Another frame took over meanwhile: it is shown the diagram in its turn.
		if (this.#editor === editor) this.#held = theirs;
		// Unsaved edits in it are edits of the file as it is now, should the save fail.
		const unsaved = !same(target, theirs);
		const spelled = (await readDiagram(after))!.root;
		this.#shown = unsaved ? theirs : spelled;
		this.#pending = unsaved ? target : undefined;
		this.#spelled = unsaved ? spelled : undefined;
		return target;
	}

	/** `target` as the file's text: an SVG's picture is the editor's, or stays the old one once that is gone. */
	async #textOf(theirs: DiagramFile, target: XmlElement, editor: EditorPort | undefined): Promise<string> {
		if (theirs.kind === "xml") return writeDiagram(target);
		return withDiagram(editor === undefined ? this.#text : await editor.svg(), target);
	}
}
