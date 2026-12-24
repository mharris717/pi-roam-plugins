import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { EditorView } from "@codemirror/view";
import { allow, constant, BACKGROUND_CONTEXT as context, deny as denied, forbidden } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { FileViewers, type ViewerStatus } from "@earendil-works/pi-roam/v1/web/files";
import { PageRoot } from "@earendil-works/pi-roam/v1/web/kit";
import { fireEvent, waitFor } from "@testing-library/dom";
import { EditBuffer, unsavedFiles } from "../buffer.ts";
import { composerOf, offerComposer, reference } from "../composers.ts";
import {
	FontSizePreference,
	TabSizePreference,
	VimPreference,
	WhitespacePreference,
	WrapPreference,
} from "../contract.ts";
import { EDIT_VIEWER } from "../edit-viewer.tsx";
import { messages } from "../messages.ts";
import { EditedFile, type EditorAccess, type OnDisk, PART_MAX, type Saved } from "../own.ts";
import { partsOf } from "../send.ts";
import { UnsavedFiles } from "../unsaved-files.tsx";
import editorWeb from "../web.tsx";

const pi = ids.workspace("pi");
const machine = ids.thing("machine");

/** Text `text` on disk; its version is made up, one per text. */
function onDisk(text: string): Extract<OnDisk, { kind: "text" }> {
	const code = [...text].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7);
	return { kind: "text", text, version: code.toString(16).padStart(64, "0") };
}

let page: PageStandIns | undefined;
let files = 0;

afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

/** A page with the editor's facet, its server a stand-in holding one file. */
async function start({
	disk: first,
	access = "use",
	address = "/",
	refuse,
	deny = false,
}: {
	readonly disk: OnDisk;
	readonly access?: EditorAccess;
	readonly address?: string;
	/** What the server throws at every save. */
	readonly refuse?: () => Error;
	/** Whether the server lets the person hold the file at all. */
	readonly deny?: boolean;
}) {
	const saves: { readonly text: string; readonly base?: string | undefined }[] = [];
	/** The size of each call's text, and the parts of the save under way. */
	const sent: number[] = [];
	let parts: string[] = [];
	const statuses: ViewerStatus[] = [];
	let disk = first;
	const followers = new Set<(next: OnDisk) => void>();
	const setDisk = (next: OnDisk) => {
		disk = next;
		for (const tell of followers) tell(next);
	};
	page = await pageStandIns(
		{
			as: { person: ids.person("anna"), name: "Anna", owner: true },
			tree: { workspace: pi, kind: ids.kind("pi.things.pi"), name: "Root" },
			serve: [
				{
					serve: (host) => {
						host.serve(
							EditedFile,
							(_params, _principal, _admitted, self) => {
								const cell = self.writable(disk);
								followers.add((next) => cell.set(next));
								return {
									access: constant(access),
									disk: self.derive([cell], ([now]) => now),
									part: async ({ text }) => {
										sent.push(text.length);
										parts.push(text);
										return {};
									},
									save: async ({ text: last, base }): Promise<Saved> => {
										sent.push(last.length);
										const text = parts.join("") + last;
										parts = [];
										saves.push({ text, base });
										if (refuse !== undefined) throw refuse();
										if (disk.kind === "text" ? disk.version !== base : base !== undefined)
											return { kind: "conflict", disk };
										const saved = onDisk(text);
										setDisk(saved);
										return { kind: "saved", version: saved.version };
									},
								};
							},
							{
								admit: () =>
									constant(deny ? denied("no Use here", messages.message("needsUse")) : allow({ access })),
							},
						);
					},
				},
			],
			preferences: [
				[VimPreference, false],
				[WhitespacePreference, false],
				[WrapPreference, true],
				[FontSizePreference, "default"],
				[TabSizePreference, "4"],
			],
			builtIns: ["things", "chrome", "commands", "preferences", "files"],
			facets: [{ name: "rcarmo.editor", facet: editorWeb }],
			address,
		},
		context,
	);
	// A path of its own per case: unsaved text is kept by path while the page's module lives.
	files += 1;
	const path = `/work/${files}/app.ts`;
	const Viewer = EDIT_VIEWER.component;
	const file = {
		name: "app.ts",
		path,
		size: 1,
		text: async () => undefined,
		url: async () => `/x/pi.files/download/${pi}/${machine}${path}?t=x`,
		page: async () => "",
	};
	const report = (status: ViewerStatus) => {
		statuses.push(status);
	};
	const show = (line?: number) => page?.render(<Viewer file={file} line={line} onStatus={report} />);
	return { page, path, saves, sent, statuses, setDisk, show };
}

/** The page's errors but those of registries this page has no plugin for: Files adds to the chat's too. */
const errorsOf = (page: PageStandIns | undefined) =>
	page?.errors.filter((error) => (error as { readonly kind?: string }).kind !== "registry_undeclared");

const find = <E extends HTMLElement>(name: string) => document.querySelector<E>(`[data-editor-${name}]`);
/** Whether it shows: a failed assertion on an element itself prints the whole document. */
const shown = (name: string) => find(name) !== null;
const status = () => find("status")?.dataset.editorStatus;

/** The open CodeMirror view. */
async function editorView(): Promise<EditorView> {
	return waitFor(() => {
		const content = find("text")?.shadowRoot?.querySelector<HTMLElement>(".cm-content");
		assert.ok(content);
		const view = EditorView.findFromDOM(content);
		assert.ok(view !== null);
		return view;
	});
}

const type = (view: EditorView, text: string) =>
	view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: "input.type" });

const press = (name: string) => {
	const button = find<HTMLButtonElement>(name);
	assert.ok(button !== null, name);
	fireEvent.click(button);
};

it("registers an Edit view for text, code and configuration files", async () => {
	const { page } = await start({ disk: onDisk("") });
	let viewer: string | undefined;
	function Probe() {
		viewer = useRegistry(FileViewers)?.get(EDIT_VIEWER.viewer)?.value.viewer;
		return null;
	}
	page?.render(<Probe />);
	await waitFor(() => assert.equal(viewer, "rcarmo.editor.edit"));
	for (const extension of "js ts tsx py go rs json yaml yml sql html css md sh toml txt".split(" "))
		assert.ok(EDIT_VIEWER.extensions.includes(extension), extension);
});

it("shows the file, tells unsaved text, and saves it over the version it was opened at", async () => {
	const opened = onDisk("const a = 1;\n");
	const { saves, show, page } = await start({ disk: opened });
	show();
	const view = await editorView();
	assert.equal(view.state.doc.toString(), "const a = 1;\n");
	assert.equal(status(), "saved");
	assert.equal(find<HTMLButtonElement>("save")?.disabled, true);

	type(view, "const b = 2;\n");
	await waitFor(() => assert.equal(status(), "unsaved"));
	press("save");
	await waitFor(() => assert.equal(status(), "saved"));
	assert.deepEqual(saves, [{ text: "const a = 1;\nconst b = 2;\n", base: opened.version }]);
	assert.ok(!shown("conflict"));

	type(view, "x");
	await waitFor(() => assert.equal(status(), "unsaved"));
	press("revert");
	await waitFor(() => assert.equal(status(), "saved"));
	assert.equal(view.state.doc.toString(), "const a = 1;\nconst b = 2;\n");
	assert.deepEqual(errorsOf(page), []);
});

it("opens at the line a link asked for", async () => {
	const { show } = await start({ disk: onDisk("one\ntwo\nthree\n") });
	show(3);
	const { state } = await editorView();
	assert.equal(state.doc.lineAt(state.selection.main.head).number, 3);
});

it("follows the file while nothing is edited", async () => {
	const { setDisk, show } = await start({ disk: onDisk("one\n") });
	show();
	const view = await editorView();
	setDisk(onDisk("two\n"));
	await waitFor(() => assert.equal(view.state.doc.toString(), "two\n"));
	assert.ok(!shown("conflict"));
	assert.equal(status(), "saved");
});

it("keeps unsaved text when the file changes, and loads or overwrites only when asked", async () => {
	const { saves, setDisk, show } = await start({ disk: onDisk("one\n") });
	show();
	const view = await editorView();
	type(view, "mine\n");
	setDisk(onDisk("agent\n"));
	await waitFor(() => assert.equal(find("conflict")?.dataset.editorConflict, "text"));
	assert.equal(view.state.doc.toString(), "one\nmine\n");
	assert.equal(find<HTMLButtonElement>("save")?.disabled, true);
	assert.deepEqual(saves, []);

	press("load");
	await waitFor(() => assert.ok(!shown("conflict")));
	assert.equal(view.state.doc.toString(), "agent\n");

	type(view, "mine\n");
	const theirs = onDisk("agent again\n");
	setDisk(theirs);
	await waitFor(() => assert.ok(shown("conflict")));
	press("overwrite");
	await waitFor(() => assert.equal(status(), "saved"));
	assert.deepEqual(saves, [{ text: "agent\nmine\n", base: theirs.version }]);
});

it("compares with the version on disk and takes its changes one by one", async () => {
	const { saves, setDisk, show } = await start({ disk: onDisk("one\ntwo\nthree\n") });
	show();
	const view = await editorView();
	assert.equal(find<HTMLButtonElement>("compare")?.disabled, true, "nothing to compare");
	type(view, "mine\n");
	await waitFor(() => assert.equal(find<HTMLButtonElement>("compare")?.disabled, false));
	press("compare");
	await waitFor(() => assert.equal(find("compare")?.getAttribute("aria-pressed"), "true"));

	const theirs = onDisk("agent\ntwo\nthree\n");
	setDisk(theirs);
	await waitFor(() => assert.ok(shown("conflict")));
	const takes = () =>
		[...view.dom.querySelectorAll<HTMLButtonElement>(".cm-chunkButtons button")].filter(({ hidden }) => !hidden);
	await waitFor(() => assert.equal(takes().length, 2, "the agent's change, and the person's"));
	const [first] = takes();
	assert.ok(first);
	fireEvent.click(first);
	assert.equal(view.state.doc.toString(), "agent\ntwo\nthree\nmine\n");
	press("overwrite");
	await waitFor(() => assert.equal(status(), "saved"));
	assert.deepEqual(saves, [{ text: "agent\ntwo\nthree\nmine\n", base: theirs.version }]);
	assert.equal(find("compare")?.getAttribute("aria-pressed"), "false", "nothing left to compare");
});

it("takes a change of the version on disk from the keyboard", async () => {
	const { show } = await start({ disk: onDisk("one\ntwo\n") });
	show();
	const view = await editorView();
	view.dispatch({ changes: { from: 4, to: 7, insert: "mine" }, selection: { anchor: 0 } });
	await waitFor(() => assert.equal(find<HTMLButtonElement>("compare")?.disabled, false));
	press("compare");
	await waitFor(() => assert.equal(find("compare")?.getAttribute("aria-pressed"), "true"));
	fireEvent.keyDown(view.contentDOM, { key: "F7", keyCode: 118 });
	assert.equal(view.state.doc.lineAt(view.state.selection.main.head).number, 2);
	fireEvent.keyDown(view.contentDOM, { key: "Enter", keyCode: 13, ctrlKey: true, altKey: true });
	assert.equal(view.state.doc.toString(), "one\ntwo\n");
});

it("sends a large file in parts the link carries, and refuses one over the limit before sending", async () => {
	const text = `${'"\t'.repeat(200_000)}\n`;
	const { saves, sent, show } = await start({ disk: onDisk(text) });
	show();
	const view = await editorView();
	type(view, "end 😀\n");
	await waitFor(() => assert.equal(status(), "unsaved"));
	press("save");
	await waitFor(() => assert.equal(status(), "saved"));
	assert.ok(saves[0]?.text === `${text}end 😀\n`, "arrives whole");
	assert.ok(sent.length > 1 && sent.every((size) => size <= PART_MAX), String(sent));

	type(view, "x".repeat(700_000));
	await waitFor(() => assert.equal(status(), "unsaved"));
	press("save");
	await waitFor(() => assert.ok(find("pane")?.textContent?.includes("too large to save")));
	assert.equal(saves.length, 1);
});

it("cuts a text between characters", () => {
	const text = `${"x".repeat(PART_MAX - 1)}😀${"y".repeat(PART_MAX)}`;
	const parts = partsOf(text);
	assert.ok(parts.join("") === text);
	assert.deepEqual(
		parts.map((part) => part.length),
		[PART_MAX - 1, PART_MAX, 2],
	);
});

it("says that a file can't be read, and still lets the person save", async () => {
	const { saves, setDisk, show } = await start({ disk: onDisk("one\n") });
	show();
	const view = await editorView();
	setDisk({ kind: "failed", details: "connection lost" });
	await waitFor(() => assert.equal(find("conflict")?.dataset.editorConflict, "failed"));
	assert.ok(find("conflict")?.textContent?.includes("connection lost"));
	assert.equal(status(), "unread");
	type(view, "mine\n");
	await waitFor(() => assert.equal(find<HTMLButtonElement>("save")?.disabled, false));
	setDisk(onDisk("one\n"));
	await waitFor(() => assert.ok(!shown("conflict")));
	press("save");
	await waitFor(() => assert.equal(status(), "saved"));
	assert.equal(saves.length, 1);
});

it("lets go of a selection whose text was replaced on disk", async () => {
	const { setDisk, show } = await start({ disk: onDisk("one\ntwo\nthree\n") });
	show();
	const view = await editorView();
	view.dispatch({ selection: { anchor: 4, head: 7 } });
	setDisk(onDisk("one\nanother line\nthree\n"));
	await waitFor(() => assert.ok(view.state.doc.toString().includes("another")));
	assert.equal(view.state.selection.main.empty, true);
});

it("names the files with unsaved text that aren't shown", async () => {
	const { page, path, show } = await start({ disk: onDisk("one\n") });
	const names = () => unsavedFiles().map((file) => file.path);
	show();
	type(await editorView(), "draft\n");
	assert.ok(!names().includes(path), "it shows");
	page?.render(<UnsavedFiles session={ids.session("pi")} />);
	const chip = await waitFor(() => {
		const found = document.querySelector(`[data-editor-unsaved-file="${path}"]`);
		assert.ok(found !== null);
		return found;
	});
	assert.equal(chip.textContent, "Unsaved: app.ts");
	show();
	await editorView();
	assert.ok(!names().includes(path));
	press("revert");
	await waitFor(() => assert.equal(status(), "saved"));
	page?.render(<UnsavedFiles session={ids.session("pi")} />);
	await waitFor(() => assert.ok(!shown("pane")));
	assert.ok(!names().includes(path));
});

it("ends a conflict once the text is what is on disk", async () => {
	const { setDisk, show } = await start({ disk: onDisk("one\n") });
	show();
	const view = await editorView();
	type(view, "mine\n");
	setDisk(onDisk("one\nagent\n"));
	await waitFor(() => assert.ok(shown("conflict")));
	view.dispatch({ changes: { from: 4, to: 9, insert: "agent\n" } });
	await waitFor(() => assert.ok(!shown("conflict")));
	assert.equal(status(), "saved");
});

it("puts the selection, with its file and lines, into the session's message field", async () => {
	const { show } = await start({ disk: onDisk("one\ntwo\nthree\n") });
	show();
	const view = await editorView();
	assert.ok(!shown("add-to-message"), "no message field shows");
	const written: string[] = [];
	const gone = offerComposer(ids.session("pi"), (text) => written.push(text));
	await waitFor(() => assert.ok(shown("add-to-message")));
	press("add-to-message");
	view.dispatch({ selection: { anchor: 4, head: 14 } });
	press("add-to-message");
	const path = `/work/${files}/app.ts`;
	assert.deepEqual(written, [`\`${path}\` `, `\`${path}\` lines 2-3:\n\`\`\`ts\ntwo\nthree\n\`\`\`\n`]);
	gone();
	await waitFor(() => assert.ok(!shown("add-to-message")));
	assert.equal(composerOf(pi), undefined);
});

it("fences quoted Markdown so its own fences can't end the quote", () => {
	const text = "```ts\nx\n```\n";
	assert.equal(reference("/a.md", { from: 1, to: 3, text }), "`/a.md` lines 1-3:\n````md\n```ts\nx\n```\n````\n");
	assert.equal(reference("/a.md", { from: 2, to: 900, text: "x".repeat(30_000) }), "`/a.md` lines 2-900 ");
});

it("comes back to a file at the cursor it was left at", async () => {
	const { page, show } = await start({ disk: onDisk("one\ntwo\nthree\n") });
	show();
	(await editorView()).dispatch({ selection: { anchor: 9 } });
	page?.render(<p>elsewhere</p>);
	await waitFor(() => assert.ok(!shown("pane")));
	show();
	assert.equal((await editorView()).state.selection.main.head, 9);
});

it("never says a deleted file is saved, and writes it again when asked", async () => {
	const { saves, setDisk, show } = await start({ disk: onDisk("one\n") });
	show();
	await editorView();
	setDisk({ kind: "missing" });
	await waitFor(() => assert.equal(find("conflict")?.dataset.editorConflict, "missing"));
	assert.equal(status(), "unsaved");
	press("overwrite");
	await waitFor(() => assert.equal(status(), "saved"));
	assert.deepEqual(saves, [{ text: "one\n", base: undefined }]);
});

it("is read only without Use on the machine", async () => {
	const { show } = await start({ disk: onDisk("one\n"), access: "read" });
	show();
	const view = await editorView();
	assert.equal(status(), "readOnly");
	assert.equal(view.state.readOnly, true);
	assert.ok(!shown("save"));
	assert.ok(!shown("revert"));
});

it("says why a file can't be opened", async () => {
	const { show, statuses } = await start({ disk: { kind: "unsupported", why: "tooLarge", size: 9_000_000 } });
	show();
	await waitFor(() =>
		assert.deepEqual(statuses.at(-1), {
			kind: "failed",
			text: "This file is too large to edit here (1 MiB at most). The menu below may offer another view of it.",
		}),
	);
	assert.ok(!find("text")?.shadowRoot);
});

it("shows a refused save in the person's words, and keeps their text", async () => {
	const { saves, show } = await start({
		disk: onDisk("one\n"),
		refuse: () => forbidden("editor: no Use", { message: messages.message("needsUse") }),
	});
	show();
	const view = await editorView();
	type(view, "mine\n");
	await waitFor(() => assert.equal(status(), "unsaved"));
	press("save");
	await waitFor(() => assert.ok(find("pane")?.textContent?.includes("Saving needs Use on the machine.")));
	assert.equal(saves.length, 1);
	assert.equal(status(), "unsaved");
	assert.equal(view.state.doc.toString(), "one\nmine\n");
	assert.equal(find<HTMLButtonElement>("save")?.disabled, false, "can be tried again");
});

it("says why a person who may not reach the file sees nothing of it", async () => {
	const { show, statuses } = await start({ disk: onDisk("secret\n"), deny: true });
	show();
	await waitFor(() => assert.deepEqual(statuses.at(-1), { kind: "failed", text: "Saving needs Use on the machine." }));
	assert.ok(!shown("pane"));
});

it("keeps unsaved text, and its undo, while the file's view is closed", async () => {
	const { page, show } = await start({ disk: onDisk("one\n") });
	show();
	type(await editorView(), "draft\n");
	await waitFor(() => assert.equal(status(), "unsaved"));
	page?.render(<p>elsewhere</p>);
	await waitFor(() => assert.ok(!shown("pane")));
	const leaving = new window.Event("beforeunload", { cancelable: true });
	window.dispatchEvent(leaving);
	assert.equal(leaving.defaultPrevented, true, "closing the page asks first");
	show();
	const view = await editorView();
	assert.equal(view.state.doc.toString(), "one\ndraft\n");
	await waitFor(() => assert.equal(status(), "unsaved"));
	press("revert");
	await waitFor(() => assert.equal(status(), "saved"));
});

it("finds unsaved text again after the plugin was turned off and on, or updated", async () => {
	const { page, path, show } = await start({ disk: onDisk("one\n") });
	show();
	type(await editorView(), "draft\n");
	page?.render(<p>the plugin is off</p>);
	await waitFor(() => assert.ok(!shown("pane")));
	// The plugin on again is a new module in the same page.
	const fresh: string = "../buffer.ts?on-again";
	const again = (await import(fresh)) as typeof import("../buffer.ts");
	assert.notEqual(again.EditBuffer, EditBuffer);
	assert.ok(again.unsavedFiles().some((file) => file.path === path));
	assert.ok(
		again
			.unsavedFiles()
			.filter((file) => file.path === path)
			.every(again.hasDraft),
	);
	show();
	assert.equal((await editorView()).state.doc.toString(), "one\ndraft\n");
	press("revert");
	await waitFor(() => assert.equal(status(), "saved"));
});

it("keeps the person's editor settings under Your preferences", async () => {
	const { page } = await start({ disk: onDisk(""), address: "/?modal=pi.chrome.me/editor" });
	function Root() {
		const Page = useRegistry(PageRoot);
		return Page === undefined ? null : <Page />;
	}
	page?.render(<Root />);
	const vim = await waitFor(() => {
		const row = find("vim-checkbox");
		assert.ok(row !== null);
		return row;
	});
	assert.ok(find("whitespace-checkbox") && find("font-size") && find("tab-size"));
	assert.equal(vim.getAttribute("aria-checked"), "false");
	await page?.user.click(vim);
	await waitFor(() => assert.equal(find("vim-checkbox")?.getAttribute("aria-checked"), "true"));
	assert.ok(JSON.stringify(page?.log.calls).includes(VimPreference.name), "kept with the person's preferences");
	assert.deepEqual(errorsOf(page), []);
});
