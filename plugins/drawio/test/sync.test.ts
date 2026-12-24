import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { readDiagram, same } from "../diagram.ts";
import { DiagramSync, type EditorPort, type SyncState } from "../sync.ts";
import { file, shape, svg } from "./diagrams.ts";

/** A file and an editor in memory, joined by a sync: what the person and the agent do to them. */
function world(text: string | undefined, options: { editable?: boolean; blank?: "svg" } = {}) {
	let version = 1;
	const w = {
		text,
		shown: "",
		writes: 0,
		loads: 0,
		merges: 0,
		savedSaid: 0,
		states: [] as SyncState[],
		refuse: undefined as string | undefined,
		beforeWrite: undefined as (() => void) | undefined,
		/** Someone writes while the editor asks where to save. */
		whileAsking: undefined as (() => void) | undefined,
		/** The person draws in the moment a merge reaches the editor. */
		beforeApply: undefined as (() => void) | undefined,
		agent(next: string | undefined) {
			w.text = next;
			version++;
		},
		draw(next: string) {
			w.shown = next;
			sync.edited(next);
		},
		get state() {
			return w.states.at(-1)?.kind;
		},
	};
	const editor: EditorPort = {
		load: async (xml) => {
			w.loads++;
			w.shown = xml;
			return xml;
		},
		apply: async (_from, to) => {
			w.merges++;
			w.beforeApply?.();
			const before = w.shown;
			w.shown = to;
			return { before, after: to };
		},
		svg: async () => svg(w.shown, "<g>drawn</g>"),
		saved: () => {
			w.savedSaid++;
		},
	};
	const sync = new DiagramSync({
		file: {
			stamp: async () => {
				const hook = w.beforeWrite;
				// The second look of a save, right before it lands.
				if (hook !== undefined && w.state === "saving") {
					w.beforeWrite = undefined;
					hook();
				}
				return w.text === undefined ? undefined : `${version}`;
			},
			read: async () => w.text!,
			writer: async () => {
				if (w.refuse !== undefined) throw new Error(w.refuse);
				const hook = w.whileAsking;
				w.whileAsking = undefined;
				hook?.();
				return async (next) => {
					w.writes++;
					w.text = next;
					version++;
				};
			},
		},
		editable: options.editable ?? true,
		...(options.blank === undefined ? {} : { blank: options.blank }),
		onState: (state) => w.states.push(state),
	});
	open.push(sync);
	return { w, sync, editor };
}

const open: DiagramSync[] = [];
afterEach(async () => {
	for (const sync of open.splice(0)) await sync.close();
});

/** An opened file. */
async function opened(text: string, options: { editable?: boolean; blank?: "svg" } = {}) {
	const made = world(text, options);
	made.sync.attach(made.editor);
	await made.sync.look();
	assert.equal(made.w.state, "saved");
	return made;
}

const holds = async (text: string | undefined, expected: string) =>
	assert.ok(same((await readDiagram(text!))!.root, (await readDiagram(expected))!.root), text);

const A = file(shape("a", "A"));

describe("a diagram file and its editor", () => {
	it("opens without writing, whatever the editor makes of the file", async () => {
		const { w, sync } = await opened(A);
		w.draw(A.replace("<mxfile>", '<mxfile host="editor">'));
		await sync.look();
		assert.equal(w.writes, 0);
		assert.equal(w.text, A);
	});

	it("saves an edit after a moment, once for several", async () => {
		const { w, sync } = await opened(A);
		w.draw(file(shape("a", "A", 5)));
		w.draw(file(shape("a", "A", 10)));
		await new Promise((resolve) => setTimeout(resolve, 400));
		await sync.look();
		assert.equal(w.writes, 1);
		await holds(w.text, file(shape("a", "A", 10)));
		assert.equal(w.state, "saved");
		assert.ok(w.savedSaid > 0, "the editor stops warning of unsaved changes");
	});

	it("shows an agent's edit in the open editor without loading it anew or writing", async () => {
		const { w, sync } = await opened(A);
		w.agent(file(shape("a", "A"), shape("b", "B")));
		await sync.look();
		await holds(w.shown, file(shape("a", "A"), shape("b", "B")));
		assert.deepEqual([w.loads, w.merges, w.writes], [1, 1, 0]);
	});

	it("merges an agent's edit with one not saved yet", async () => {
		const { w, sync } = await opened(A);
		w.draw(file(shape("a", "A", 70)));
		w.agent(file(shape("a", "Renamed"), shape("b", "B")));
		await sync.look();
		await holds(w.text, file(shape("a", "Renamed", 70), shape("b", "B")));
		await holds(w.shown, w.text!);
	});

	it("merges a write that lands between its check and its save", async () => {
		const { w, sync } = await opened(A);
		w.beforeWrite = () => w.agent(file(shape("a", "A"), shape("b", "B")));
		w.draw(file(shape("a", "A", 70)));
		await sync.look();
		await holds(w.text, file(shape("a", "A", 70), shape("b", "B")));
	});

	it("merges a write that lands while it asks where to save", async () => {
		const { w, sync } = await opened(A);
		w.whileAsking = () => w.agent(file(shape("a", "A"), shape("b", "B")));
		w.draw(file(shape("a", "A", 70)));
		await sync.look();
		await holds(w.text, file(shape("a", "A", 70), shape("b", "B")));
		assert.equal(w.writes, 1);
	});

	it("keeps what the person draws while an agent's edit is being shown", async () => {
		const { w, sync } = await opened(A);
		w.beforeApply = () => {
			w.shown = file(shape("a", "A"), shape("quick", "Quick"));
		};
		w.agent(file(shape("a", "Renamed")));
		await sync.look();
		await holds(w.text, file(shape("a", "Renamed"), shape("quick", "Quick")));
	});

	it("never brings back a cell the agent deleted after the person's save", async () => {
		const { w, sync } = await opened(A);
		w.draw(file(shape("a", "A"), shape("b", "B")));
		await sync.look();
		w.agent(A);
		await sync.look();
		w.draw(file(shape("a", "A", 5)));
		await sync.look();
		await holds(w.text, file(shape("a", "A", 5)));
	});

	it("never writes over a file it can't read, and lands the edit once it can", async () => {
		const { w, sync } = await opened(A);
		w.agent("<mxfile><diagram");
		w.draw(file(shape("a", "A", 5)));
		await sync.look();
		assert.equal(w.state, "broken");
		assert.equal(w.text, "<mxfile><diagram");
		w.agent(file(shape("a", "Fixed")));
		await sync.look();
		await holds(w.text, file(shape("a", "Fixed", 5)));
		assert.equal(w.state, "saved");
	});

	it("doesn't make a deleted file again, and goes on when it is back", async () => {
		const { w, sync } = await opened(A);
		w.agent(undefined);
		w.draw(file(shape("a", "A", 5)));
		await sync.look();
		assert.equal(w.state, "gone");
		assert.equal(w.text, undefined);
		w.agent(A);
		await sync.look();
		await holds(w.text, file(shape("a", "A", 5)));
	});

	it("says why a save was refused and saves at the next try", async () => {
		const { w, sync } = await opened(A);
		w.refuse = "Disk full";
		w.draw(file(shape("a", "A", 5)));
		await sync.look();
		assert.deepEqual(w.states.at(-1), { kind: "failed", why: "Disk full" });
		assert.equal(w.text, A);
		w.refuse = undefined;
		await sync.look();
		await holds(w.text, file(shape("a", "A", 5)));
	});

	it("only follows for a person who may not change it", async () => {
		const { w, sync } = await opened(A, { editable: false });
		w.draw(file(shape("a", "A", 5)));
		await sync.look();
		assert.equal(w.text, A);
		w.agent(file(shape("a", "New")));
		await sync.look();
		await holds(w.shown, file(shape("a", "New")));
		assert.equal(w.writes, 0);
	});

	it("gives an editor that starts anew the edits not saved yet", async () => {
		const { w, sync, editor } = await opened(A);
		w.refuse = "Offline";
		w.draw(file(shape("a", "A", 5)));
		await sync.look();
		w.shown = "";
		sync.attach(editor);
		await sync.look();
		await holds(w.shown, file(shape("a", "A", 5)));
		w.refuse = undefined;
		await sync.look();
		await holds(w.text, file(shape("a", "A", 5)));
	});

	it("saves the last edit as it closes", async () => {
		const { w, sync } = await opened(A);
		w.draw(file(shape("a", "A", 5)));
		await sync.close();
		await holds(w.text, file(shape("a", "A", 5)));
	});

	it("draws an SVG anew at a save, its diagram plain, and keeps its picture where the editor is gone", async () => {
		const { w, sync } = await opened(svg(A, "<g>old</g>"));
		w.draw(file(shape("a", "A", 5)));
		await sync.look();
		assert.match(w.text!, /<g>drawn<\/g>/);
		await holds(w.text, file(shape("a", "A", 5)));
		w.draw(file(shape("a", "A", 9)));
		await sync.close();
		assert.match(w.text!, /<g>drawn<\/g>/);
		await holds(w.text, file(shape("a", "A", 9)));
	});

	it("keeps an agent's edit where the person's reached the editor in that moment and was told as well", async () => {
		const { w, sync } = await opened(A);
		w.beforeApply = () => {
			w.beforeApply = undefined;
			w.draw(file(shape("a", "A", 70)));
		};
		w.agent(file(shape("a", "Renamed")));
		await sync.look();
		await sync.look();
		await holds(w.text, file(shape("a", "Renamed", 70)));
	});

	it("saves what is drawn in an empty SVG file as an SVG, also as it closes", async () => {
		const { w, sync } = await opened("", { blank: "svg" });
		assert.equal(w.text, "");
		w.draw(A);
		await sync.look();
		assert.match(w.text!, /^<svg[\s\S]*<g>drawn<\/g>/);
		await holds(w.text, A);
		const other = await opened("", { blank: "svg" });
		other.w.draw(A);
		await other.sync.close();
		assert.match(other.w.text!, /^<svg/);
		await holds(other.w.text, A);
	});

	it("says a picture without a diagram is one", async () => {
		const { w, sync } = world("<svg/>");
		await sync.look();
		assert.equal(w.state, "plain");
	});
});
