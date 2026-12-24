import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { FILES_TEXT_MAX } from "@earendil-works/pi-roam/v1/files";
import { readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, person, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import {
	FontSizePreference,
	TabSizePreference,
	VimPreference,
	WhitespacePreference,
	WrapPreference,
} from "../contract.ts";
import { versionOf } from "../disk.ts";
import { changeBetween, formatFile, indentOf, parseFile } from "../format.ts";
import { EditedFile, type OnDisk, PARTS_MAX } from "../own.ts";
import { placeOfDownload } from "../place.ts";
import { partsOf } from "../send.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let server: TestServer;
let folder: string;
let session: ReturnType<typeof ids.workspace>;
let machine: MachineId;
let root: PiRoamPrincipal;
let viewer: PiRoamPrincipal;
let stranger: PiRoamPrincipal;

before(async () => {
	folder = await realpath(await mkdtemp(join(tmpdir(), "editor-")));
	server = await testServer({ plugins: [ROOT] }, context);
	const admin = await owner(server, context);
	root = admin;
	await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const by = { kind: "person", person: admin.person } as const;
		const made = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Demo", input: { folder: ids.folder(folder) }, by },
			ctx,
		);
		// A session's folder is its place's: a project's own is only what its sessions start in.
		const editing = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: made.workspace, name: "Editing", input: {}, by },
			ctx,
		);
		session = editing.workspace;
		const one = await ctx.get(OneThing, { kind: ThisDevice.name });
		machine = (await until(one.thing, (thing) => thing !== "", ctx)) as MachineId;
	}, context);
	viewer = await person(server, { name: "Vera", in: [session], role: "viewer" }, context);
	stranger = await person(server, { name: "Sam" }, context);
});

after(async () => {
	await server?.close(context);
	await rm(folder, { recursive: true, force: true });
});

/** Runs `use` with `who`'s hold of the file at `path`, as a page holds it. */
async function editing<T>(
	who: PiRoamPrincipal,
	path: string,
	use: (file: {
		readonly access: "use" | "read";
		readonly disk: (want: (disk: OnDisk) => boolean) => Promise<OnDisk>;
		readonly save: (text: string, base?: string, upload?: string, signal?: AbortSignal) => Promise<unknown>;
		readonly part: (upload: string, index: number, text: string) => Promise<unknown>;
	}) => Promise<T>,
): Promise<T> {
	const client = await server.client(who, context);
	return client.root(async (ctx) => {
		const file = await ctx.get(EditedFile, { workspace: session, machine, path });
		const access = await until(file.access, () => true, within("the file", ctx));
		return use({
			access,
			disk: (want) => until(file.disk, want, within("the file", ctx)),
			save: (text, base, upload, signal) =>
				file.save(
					{ text, ...(base === undefined ? {} : { base }), ...(upload === undefined ? {} : { upload }) },
					signal === undefined ? ctx : withAbortSignal(signal, ctx),
				),
			part: (upload, index, text) => file.part({ upload, index, text }, ctx),
		});
	}, context);
}

const holding = (text: string) => (disk: OnDisk) => disk.kind === "text" && disk.text === text;
const versionOfText = (text: string) => versionOf(new TextEncoder().encode(text));

async function written(name: string, text: string | Uint8Array): Promise<string> {
	const path = join(folder, name);
	await writeFile(path, text);
	return path;
}

it("saves over the version it was opened at, and keeps the file's mode", async () => {
	const path = await written("run.sh", "echo one\n");
	await chmod(path, 0o755);
	await editing(root, path, async (file) => {
		assert.equal(file.access, "use");
		const disk = await file.disk(holding("echo one\n"));
		assert.ok(disk.kind === "text");
		assert.equal(disk.version, versionOfText("echo one\n"));
		const saved = await file.save("echo two\n", disk.version);
		assert.deepEqual(saved, { kind: "saved", version: versionOfText("echo two\n") });
		await file.disk(holding("echo two\n"));
	});
	assert.equal(await readFile(path, "utf8"), "echo two\n");
	assert.equal((await stat(path)).mode & 0o777, 0o755);
});

it("writes nothing over a version it wasn't made from, and answers what is there", async () => {
	const path = await written("agent.ts", "one\n");
	await editing(root, path, async (file) => {
		const disk = await file.disk(holding("one\n"));
		assert.ok(disk.kind === "text");
		await writeFile(path, "the agent's\n");
		const theirs = { kind: "text", text: "the agent's\n", version: versionOfText("the agent's\n") };
		assert.deepEqual(await file.save("mine\n", disk.version), { kind: "conflict", disk: theirs });
		assert.equal(await readFile(path, "utf8"), "the agent's\n");
		// Naming no version creates a file, and never replaces one.
		assert.deepEqual(await file.save("mine\n"), { kind: "conflict", disk: theirs });
		// Overwriting names the version the person was told of.
		assert.equal(((await file.save("mine\n", theirs.version)) as { kind: string }).kind, "saved");
	});
	assert.equal(await readFile(path, "utf8"), "mine\n");
});

it("lets one of two saves made from the same version through", async () => {
	const path = await written("race.txt", "start\n");
	const base = versionOfText("start\n");
	const kinds = await Promise.all(
		["a\n", "b\n"].map((text) =>
			editing(root, path, async (file) => ((await file.save(text, base)) as { kind: string }).kind),
		),
	);
	assert.deepEqual(kinds.sort(), ["conflict", "saved"]);
});

it("follows changes, deletion and return of the file on disk", async () => {
	const path = await written("follow.md", "# One\n");
	await editing(root, path, async (file) => {
		await file.disk(holding("# One\n"));
		await writeFile(path, "# Two\n");
		await file.disk(holding("# Two\n"));
		await unlink(path);
		await file.disk((disk) => disk.kind === "missing");
		assert.equal(((await file.save("# Three\n", versionOfText("# Two\n"))) as { kind: string }).kind, "conflict");
		assert.equal(((await file.save("# Three\n")) as { kind: string }).kind, "saved");
		await file.disk(holding("# Three\n"));
	});
	assert.equal(await readFile(path, "utf8"), "# Three\n");
});

it("opens a viewer's file read only and refuses their save", async () => {
	const path = await written("read.py", "print(1)\n");
	await editing(viewer, path, async (file) => {
		assert.equal(file.access, "read");
		await file.disk(holding("print(1)\n"));
		await assert.rejects(file.save("print(2)\n", versionOfText("print(1)\n")), /needs Use/);
	});
	assert.equal(await readFile(path, "utf8"), "print(1)\n");
});

it("keeps a viewer inside the place's folders, through links too", async () => {
	const outside = await realpath(await mkdtemp(join(tmpdir(), "editor-outside-")));
	try {
		await writeFile(join(outside, "secret.txt"), "secret\n");
		await mkdir(join(folder, "links"), { recursive: true });
		await symlink(join(outside, "secret.txt"), join(folder, "links", "out.txt"));
		for (const path of [join(outside, "secret.txt"), join(folder, "links", "out.txt")])
			await editing(viewer, path, async (file) => {
				const disk = await file.disk((now) => now.kind !== "missing");
				assert.ok(disk.kind === "failed", disk.kind);
				assert.equal(disk.message?.key, "outsideFolders");
			});
	} finally {
		await rm(outside, { recursive: true, force: true });
	}
});

it("says a file is missing once its folder is gone, to a viewer too, and saves it once the folder is back", async () => {
	await mkdir(join(folder, "going"), { recursive: true });
	const path = await written("going/away.txt", "one\n");
	await editing(viewer, path, async (theirs) => {
		await theirs.disk(holding("one\n"));
		await editing(root, path, async (file) => {
			await file.disk(holding("one\n"));
			await rm(join(folder, "going"), { recursive: true });
			await file.disk((disk) => disk.kind === "missing");
			await theirs.disk((disk) => disk.kind === "missing");
			await assert.rejects(file.save("two\n"), /folder isn't there/);
			await mkdir(join(folder, "going"));
			assert.equal(((await file.save("two\n")) as { kind: string }).kind, "saved");
			await theirs.disk(holding("two\n"));
		});
	});
});

it("follows a file through a link to it", async () => {
	const path = await written("target.txt", "one\n");
	const link = join(folder, "link.txt");
	await symlink(path, link);
	await editing(root, link, async (file) => {
		await file.disk(holding("one\n"));
		await writeFile(path, "two\n");
		await file.disk(holding("two\n"));
	});
});

it("keeps following after saves cancelled halfway", async () => {
	for (const delay of [1, 2, 3, 3, 4, 4, 5, 6]) {
		const path = await written("cancelled.txt", "start\n");
		await editing(root, path, async (file) => {
			await file.disk(holding("start\n"));
			const cancelling = new AbortController();
			setTimeout(() => cancelling.abort(), delay);
			await file.save("mine\n", versionOfText("start\n"), undefined, cancelling.signal).catch(() => {});
			// One save of a file runs at a time: this one, which writes nothing, answers once the cancelled one is over.
			await file.save("nothing\n", versionOfText("no such version"));
			await writeFile(path, `after ${delay}\n`);
			await file.disk(holding(`after ${delay}\n`));
		});
	}
});

it("saves a file just under the limit in parts, in order", async () => {
	const text = `"\t\\\n`.repeat(FILES_TEXT_MAX / 4);
	const path = await written("near.txt", "small\n");
	const parts = partsOf(text);
	const last = parts.pop() ?? "";
	assert.equal(parts.length, PARTS_MAX);
	const upload = crypto.randomUUID();
	await editing(root, path, async (file) => {
		for (const [index, part] of parts.entries()) await file.part(upload, index, part);
		const saved = (await file.save(last, versionOfText("small\n"), upload)) as { kind: string };
		assert.equal(saved.kind, "saved");
		await assert.rejects(file.save(last, versionOfText(text), upload), /part of the text is missing/);
		await assert.rejects(file.part(crypto.randomUUID(), 1, "x"), /part of the text is missing/);
	});
	assert.ok((await readFile(path, "utf8")) === text);
	await editing(viewer, path, async (file) => {
		await assert.rejects(file.part(upload, 0, "x"), /needs Use/);
	});
});

it("refuses a person with no access to the place", async () => {
	const path = await written("private.txt", "private\n");
	await assert.rejects(editing(stranger, path, async (file) => file.disk(() => true)));
});

it("says why a file that isn't editable text can't be opened", async () => {
	const binary = await written("binary.txt", new Uint8Array([97, 0, 98]));
	const latin = await written("latin.txt", new Uint8Array([0xe9, 0x74, 0xe9]));
	const large = await written("large.txt", "x".repeat(FILES_TEXT_MAX + 1));
	const why = (path: string) => editing(root, path, (file) => file.disk((disk) => disk.kind !== "missing"));
	assert.deepEqual(await why(binary), { kind: "unsupported", why: "notText", size: 3 });
	assert.deepEqual(await why(latin), { kind: "unsupported", why: "notText", size: 3 });
	assert.deepEqual(await why(large), { kind: "unsupported", why: "tooLarge", size: FILES_TEXT_MAX + 1 });
});

it("declares the person's preferences, and reads a bad value as the default", async () => {
	const declared = (await server.host.registry(Preferences, context)).value;
	for (const { name } of [VimPreference, FontSizePreference, WhitespacePreference, WrapPreference, TabSizePreference])
		assert.ok(declared.has(name), name);
	assert.equal(readPreferenceValue(VimPreference, { version: 1, value: true }), true);
	assert.equal(readPreferenceValue(TabSizePreference, { version: 1, value: "3" }), TabSizePreference.default);
	assert.equal(readPreferenceValue(FontSizePreference, { version: 1, value: "900" }), FontSizePreference.default);
});

it("keeps line endings and the byte-order mark through an edit", () => {
	for (const text of ["a\r\nb\r\n", "\uFEFFa\nb", "a\nb\r\nc\n", "", "\uFEFFa\r\n"]) {
		const { doc, format } = parseFile(text);
		assert.equal(formatFile(doc, format), text, JSON.stringify(text));
	}
	const { doc, format } = parseFile("a\r\nb\r\n");
	assert.equal(formatFile(`${doc}c\n`, format), "a\r\nb\r\nc\r\n");
});

it("indents as the file does, else by the person's tab size", () => {
	assert.equal(indentOf("a\n\tb\n", 4), "\t");
	assert.equal(indentOf("a:\n  b: 1\n", 2), "  ");
});

it("changes only what differs between two texts", () => {
	const from = "one\ntwo\nthree\n";
	const to = "one\n2\nthree\n";
	const change = changeBetween(from, to);
	assert.equal(from.slice(0, change.from) + change.insert + from.slice(change.to), to);
	assert.ok(change.from >= 4 && change.to <= 7);
});

it("reads a file's place from its download address, and from no other", () => {
	const place = { workspace: ids.workspace("place"), machine: ids.thing("machine") };
	assert.deepEqual(placeOfDownload(`/x/pi.files/download/${place.workspace}/${place.machine}/home/a.ts?t=1`), place);
	assert.equal(placeOfDownload("/x/pi.files/other/a/b/c"), undefined);
	assert.equal(placeOfDownload("/x/pi.files/download/a"), undefined);
});
