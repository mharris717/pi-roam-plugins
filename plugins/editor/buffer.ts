// One open file in the editor: its CodeMirror view, the version on disk its text was made from (its base), and what
// happens when either changes.
//
// - Nothing edited: a change on disk (an agent's) shows at once, as the smallest edit, the cursor and scroll kept.
// - Edited: a change on disk is a conflict, told and never applied by itself; the person loads it or overwrites it.
// - A save names its base. The server writes nothing over any other version, so a change the page hasn't heard of yet
//   is a conflict too. Overwriting names the version the person was told of: one newer still is a conflict again.
//
// Unsaved text outlives the view (another tab, another file, the pane closed) in `DRAFTS`, with its undo history, for
// as long as the page is open; closing the page asks first.

import { defaultKeymap, history, historyField, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorState, type Extension, Prec, Transaction } from "@codemirror/state";
import {
	drawSelection,
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	highlightSpecialChars,
	highlightTrailingWhitespace,
	highlightWhitespace,
	keymap,
	lineNumbers,
} from "@codemirror/view";
import { Vim, vim } from "@replit/codemirror-vim";
import type { EditorFontSize, EditorTabSize } from "./contract.ts";
import { changeBetween, type FileFormat, formatFile, indentOf, parseFile } from "./format.ts";
import { languageOf } from "./languages.ts";
import { LOOK, textSize } from "./look.ts";
import type { OnDisk, Saved } from "./own.ts";

/** The person's preferences as the editor takes them. */
export type EditorOptions = {
	readonly vim: boolean;
	readonly fontSize: EditorFontSize;
	readonly whitespace: boolean;
	readonly tabSize: EditorTabSize;
};

/** What the page shows of a buffer: whether it has unsaved text, and what is on disk instead of its base. */
export type BufferState = { readonly dirty: boolean; readonly conflict: OnDisk | undefined };

/** A version of the file: its text as the editor holds it, how it is written, and its version on disk (none: no file). */
type Base = { readonly doc: string; readonly format: FileFormat; readonly version: string | undefined };

/** Unsaved text whose view is gone: the editor's state, serialised, and its base. */
type Draft = { readonly state: unknown; readonly base: Base };

/** The unsaved text of files not shown, by file, while the page is open. */
const DRAFTS = new Map<string, Draft>();

/** Whether file `key` has unsaved text kept from an earlier view. */
export function hasDraft(key: string): boolean {
	return DRAFTS.has(key);
}

/** The buffers whose view is open. */
const OPEN = new Set<EditBuffer>();

/** Asks before the page closes on unsaved text, shown or kept: it lives nowhere else. */
function leaving(event: BeforeUnloadEvent): void {
	if (DRAFTS.size > 0 || [...OPEN].some((buffer) => buffer.state.dirty)) event.preventDefault();
}

/** Marks the transactions that load the file: not the person's edits. */
const Loaded = Annotation.define<boolean>();

/** What `EditBuffer` is made with. */
export type BufferSpec = {
	/** What its unsaved text is kept by: the file's workspace, machine and path. */
	readonly key: string;
	readonly name: string;
	readonly parent: HTMLElement;
	readonly root: ShadowRoot;
	readonly disk: OnDisk;
	readonly label: string;
	readonly writable: boolean;
	readonly options: EditorOptions;
	/** The line to open at (1-based), if one was asked for. */
	readonly line: number | undefined;
	/** The person asked to save, from a key or Vim's `:w`. */
	readonly onSave: () => void;
};

/** A file open in the editor (see the file's head). */
export class EditBuffer {
	readonly view: EditorView;
	readonly #key: string;
	readonly #listeners = new Set<() => void>();
	readonly #access = new Compartment();
	readonly #name = new Compartment();
	readonly #options = new Compartment();
	#base: Base;
	/** What was last told to be on disk. */
	#disk: OnDisk;
	#state: BufferState = { dirty: false, conflict: undefined };

	constructor(spec: BufferSpec) {
		this.#key = spec.key;
		this.#disk = spec.disk;
		const draft = DRAFTS.get(spec.key);
		DRAFTS.delete(spec.key);
		this.#base = draft?.base ?? baseOf(spec.disk);
		const extensions: Extension = [
			this.#options.of(optionsOf(spec.options, this.#base.doc)),
			this.#access.of(EditorState.readOnly.of(!spec.writable)),
			this.#name.of(EditorView.contentAttributes.of({ "aria-label": spec.label })),
			Prec.high(keymap.of([{ key: "Mod-s", run: saveView, preventDefault: true }])),
			// `\n` only, so a `\r` of a file mixing line endings is a character, kept as it is.
			EditorState.lineSeparator.of("\n"),
			lineNumbers(),
			foldGutter(),
			highlightSpecialChars(),
			history(),
			drawSelection(),
			indentOnInput(),
			bracketMatching(),
			highlightActiveLine(),
			highlightActiveLineGutter(),
			highlightSelectionMatches(),
			search({ top: true }),
			languageOf(spec.name),
			LOOK,
			keymap.of([...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
			EditorView.updateListener.of((update) => {
				if (update.docChanged) this.#settle();
			}),
		];
		const config = { extensions };
		const state =
			draft === undefined
				? EditorState.create({ ...config, doc: this.#base.doc })
				: EditorState.fromJSON(draft.state, config, { history: historyField });
		this.view = new EditorView({ state, parent: spec.parent, root: spec.root });
		SAVES.set(this.view, spec.onSave);
		OPEN.add(this);
		window.addEventListener("beforeunload", leaving);
		if (spec.line !== undefined && draft === undefined) this.reveal(spec.line);
		this.#settle();
		this.disk(spec.disk);
	}

	/** What the page shows, the same object until it changes. */
	get state(): BufferState {
		return this.#state;
	}

	subscribe(changed: () => void): () => void {
		this.#listeners.add(changed);
		return () => this.#listeners.delete(changed);
	}

	/** Takes what is on disk now (see the file's head). */
	disk(now: OnDisk): void {
		this.#disk = now;
		// A file that can't be read says nothing of its text: what is open stays as it is.
		if (now.kind === "failed") return;
		const same = now.kind === "text" ? now.version === this.#base.version : this.#gone(now);
		// Nothing of the person's to lose: nothing edited, or both made the same text.
		const takes = now.kind === "text" && (!this.#dirty() || parseFile(now.text).doc === this.#doc());
		if (same) this.#show(undefined);
		else if (takes) this.#load(now);
		else this.#show(now);
	}

	/** Loads what is on disk over the person's changes, which one undo brings back. */
	loadDisk(): void {
		const { conflict } = this.#state;
		if (conflict?.kind === "text") this.#load(conflict, true);
	}

	/** Takes back every unsaved change: the text as last loaded or saved; one undo brings them back. */
	revert(): void {
		const change = changeBetween(this.#doc(), this.#base.doc);
		this.view.dispatch({ changes: change, userEvent: "revert" });
	}

	/**
	 * What a save sends: the text as its file is written, and the version it replaces: the base, or with `overwrite`
	 * the one the person was told is there instead.
	 */
	toSave(overwrite: boolean): { readonly text: string; readonly base?: string } {
		const { conflict } = this.#state;
		const version = !overwrite ? this.#base.version : conflict?.kind === "text" ? conflict.version : undefined;
		const text = formatFile(this.#doc(), this.#base.format);
		return version === undefined ? { text } : { text, base: version };
	}

	/** Takes the answer to a save of `sent` (`toSave`): text typed meanwhile stays unsaved. */
	saved(sent: { readonly text: string; readonly base?: string }, answer: Saved): void {
		if (answer.kind === "conflict") {
			this.disk(answer.disk);
			return;
		}
		const { doc, format } = parseFile(sent.text);
		// A file emptied of its line breaks keeps the ending it had.
		this.#base = { doc, format: doc.includes("\n") ? format : this.#base.format, version: answer.version };
		// Someone may have written over it already; what is told still of the version replaced is only late.
		if (this.#disk.kind === "text" && this.#disk.version !== sent.base) this.disk(this.#disk);
		else this.#show(undefined);
	}

	setWritable(writable: boolean): void {
		this.view.dispatch({ effects: this.#access.reconfigure(EditorState.readOnly.of(!writable)) });
	}

	setLabel(label: string): void {
		this.view.dispatch({
			effects: this.#name.reconfigure(EditorView.contentAttributes.of({ "aria-label": label })),
		});
	}

	setOptions(options: EditorOptions): void {
		this.view.dispatch({ effects: this.#options.reconfigure(optionsOf(options, this.#doc())) });
	}

	/** Puts the cursor on `line` (1-based; the last for one past the end) and brings it into sight. */
	reveal(line: number): void {
		const { doc } = this.view.state;
		const { from } = doc.line(Math.min(Math.max(line, 1), doc.lines));
		this.view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
	}

	/** Ends the view; unsaved text is kept for the file's next one. */
	close(): void {
		if (this.#dirty())
			DRAFTS.set(this.#key, { state: this.view.state.toJSON({ history: historyField }), base: this.#base });
		OPEN.delete(this);
		if (OPEN.size === 0 && DRAFTS.size === 0) window.removeEventListener("beforeunload", leaving);
		this.view.destroy();
	}

	#doc(): string {
		return this.view.state.doc.toString();
	}

	#dirty(): boolean {
		return this.view.state.doc.length !== this.#base.doc.length || this.#doc() !== this.#base.doc;
	}

	/** Whether `now`, which is no text, is what the base says: no file. */
	#gone(now: OnDisk): boolean {
		return now.kind === "missing" && this.#base.version === undefined;
	}

	/** Makes `disk` the base and the text; `undoable` as one step of the person's history. */
	#load(disk: Extract<OnDisk, { kind: "text" }>, undoable = false): void {
		this.#base = baseOf(disk);
		const changes = changeBetween(this.#doc(), this.#base.doc);
		this.view.dispatch({
			changes,
			annotations: [Loaded.of(true), Transaction.addToHistory.of(undoable)],
		});
		this.#show(undefined);
	}

	#show(conflict: OnDisk | undefined): void {
		this.#state = { dirty: this.#dirty(), conflict };
		for (const changed of this.#listeners) changed();
	}

	/** After an edit: whether the text is unsaved now, told only when that changes. */
	#settle(): void {
		const dirty = this.#dirty();
		if (dirty === this.#state.dirty) return;
		this.#state = { ...this.#state, dirty };
		for (const changed of this.#listeners) changed();
	}
}

/** How each open view saves: Vim's `:w` is one command for every editor of the page. */
const SAVES = new WeakMap<EditorView, () => void>();

/** Saves `view`'s file (Cmd/Ctrl+S, `:w`). */
function saveView(view: EditorView): boolean {
	SAVES.get(view)?.();
	return true;
}

Vim.defineEx("write", "w", (cm: { readonly cm6?: EditorView }) => {
	if (cm.cm6 !== undefined) saveView(cm.cm6);
});

/** `disk` as a base; a file that isn't there, or isn't text, is an empty one. */
function baseOf(disk: OnDisk): Base {
	if (disk.kind !== "text") return { doc: "", format: { crlf: false, bom: false }, version: undefined };
	return { ...parseFile(disk.text), version: disk.version };
}

/** The extensions of the person's preferences, for a file holding `doc`. */
function optionsOf({ vim: keys, fontSize, whitespace, tabSize }: EditorOptions, doc: string): Extension {
	const columns = Number(tabSize);
	return [
		// First of every keymap: Vim takes the keys it knows.
		keys ? Prec.highest(vim({ status: true })) : [],
		textSize(fontSize),
		whitespace ? [highlightWhitespace(), highlightTrailingWhitespace()] : [],
		EditorState.tabSize.of(columns),
		indentUnit.of(indentOf(doc, columns)),
	];
}
