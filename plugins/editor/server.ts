// Server facet for `rcarmo.editor`: registers the personal editor preferences and serves `EditedFile`, a machine's file
// read, followed and saved as Files lets the person reach it: Use on the machine saves anywhere, Read alone only reads,
// and only in the place's folders (`placeAccess`, `reachablePath`).

import {
	type Admission,
	allow,
	type Context,
	constant,
	defineFacet,
	deny,
	type FollowObserver,
	forbidden,
	invalid,
	isChordError,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { foldersNow, PlaceFoldersOf, placeAccess, reachablePath } from "@earendil-works/pi-roam/v1/server/files";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import {
	FontSizePreference,
	TabSizePreference,
	VimPreference,
	WhitespacePreference,
	WrapPreference,
} from "./contract.ts";
import { failureOf, followDisk, missingPath, readDisk, saveDisk } from "./disk.ts";
import { messages } from "./messages.ts";
import { EditedFile, type EditorAccess, type OnDisk } from "./own.ts";
import { Uploads } from "./uploads.ts";

export default defineFacet((host, self) => {
	self.contribute(Preferences, [
		VimPreference,
		FontSizePreference,
		WhitespacePreference,
		WrapPreference,
		TabSizePreference,
	]);

	// One save or read of a file at a time in this server, whoever asks and from whichever workspace, by machine and path.
	const turns = new Map<string, Promise<unknown>>();
	const inTurn = async <T>(file: string, work: () => Promise<T>): Promise<T> => {
		const before = turns.get(file);
		const mine = (async () => {
			await before?.catch(() => {});
			return work();
		})();
		turns.set(file, mine);
		try {
			return await mine;
		} finally {
			if (turns.get(file) === mine) turns.delete(file);
		}
	};

	host.serve(
		EditedFile,
		({ workspace, machine, path }, _principal, { access }, own) => {
			const things = own.get(Things, {});
			const keep = own.registry(MachineConnections);
			const place = access === "read" ? own.get(PlaceFoldersOf, { workspace, machine }) : undefined;

			const reach = async (context: Context): Promise<MachineHost> => {
				const at = await reachMachine(things, keep.value, workspace, machine, context);
				if (at === undefined)
					throw invalid("args", `editor: machine ${machine} can't be reached`, {
						message: messages.message("unreachable"),
					});
				return at;
			};
			/**
			 * Where the file is, links followed, and inside the place's folders for a person with Read alone; `undefined`
			 * where it isn't there, nor, for a person with Use, the folder it would go in.
			 */
			const placed = async (at: MachineHost, context: Context): Promise<string | undefined> => {
				const real = await at.env.canonicalPath(path, context);
				const missing = !real.ok && real.error.code === "not_found";
				if (place === undefined)
					return missing
						? missingPath(at, path, context)
						: reachablePath(at, { kind: "use" }, workspace, path, context);
				const reach = { kind: "read", folders: await foldersNow(place, context) } as const;
				try {
					return await reachablePath(at, reach, workspace, path, context);
				} catch (error) {
					// Forbidden, there or not, unless the place's folders are where it is missing.
					if (missing && isChordError(error) && error.code !== "forbidden") return undefined;
					throw error;
				}
			};
			const read = async (context: Context): Promise<OnDisk> => {
				try {
					const at = await reach(context);
					const real = await placed(at, context);
					if (real === undefined) return { kind: "missing" };
					return await inTurn(`${machine}\n${real}`, () => readDisk(at, real, context));
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					return failureOf(error);
				}
			};

			// Tells the followers what is on disk now, while someone follows it.
			let tell: (() => Promise<void>) | undefined;
			const uploads = new Uploads();
			const needsUse = () => {
				if (access !== "use")
					throw forbidden("editor: saving needs Use on the machine", { message: messages.message("needsUse") });
			};

			return {
				access: constant<EditorAccess>(access),
				disk: own.follow(async (observer: FollowObserver<OnDisk>, ctx) => {
					// Watched before it is read: a change made during the read is read again.
					let last: OnDisk = { kind: "missing" };
					let telling: Promise<void> = Promise.resolve();
					let stopped = false;
					let retrying: ReturnType<typeof setTimeout> | undefined;
					const retry = (disk: OnDisk) => {
						clearTimeout(retrying);
						if (disk.kind === "failed" && !stopped) retrying = setTimeout(changed, RETRY_MS);
					};
					// Always in the follow's own context: a save cancelled halfway takes nothing from the followers.
					const again = (): Promise<void> => {
						telling = telling
							.then(async () => {
								if (stopped) return;
								const next = await read(ctx);
								if (stopped) return;
								retry(next);
								if (sameDisk(last, next)) return;
								last = next;
								observer.advance({ kind: "value", value: next, ops: [["r", next]], retired: false }, ctx);
							})
							// Only the follow's own end gets here; a read that failed is told as its value.
							.catch(() => {});
						return telling;
					};
					const changed = () => void again();
					const stop = await followDisk(reach, path, changed, ctx);
					last = await read(ctx);
					retry(last);
					tell = again;
					// The place's folders changed: what a person with Read reaches is checked anew.
					const folders = await place?.folders.watch(ctx);
					folders?.start(async (call) => {
						if (call.kind === "value") changed();
					});
					return {
						value: last,
						detach: () => {
							stopped = true;
							clearTimeout(retrying);
							if (tell === again) tell = undefined;
							stop();
							void folders?.stop();
						},
					};
				}),
				part: async ({ upload, index, text }) => {
					needsUse();
					uploads.add(upload, index, text);
					return {};
				},
				save: async ({ text: rest, base, upload }, ctx) => {
					needsUse();
					const text = upload === undefined ? rest : uploads.take(upload) + rest;
					const at = await reach(ctx);
					const real = await placed(at, ctx);
					if (real === undefined)
						throw invalid("args", "editor: the file's folder isn't there", {
							message: messages.message("folderMissing"),
						});
					const saved = await inTurn(`${machine}\n${real}`, () => saveDisk(at, real, { text, base }, ctx));
					// Told before the answer, so the page never takes its own save for someone else's change.
					await tell?.();
					return saved;
				},
			};
		},
		{
			admit: (params, principal, own) => {
				const caller = callerOfPrincipal(principal);
				if (caller.kind !== "person") return constant(NOT_A_PERSON);
				return own.derive([placeAccess(params, caller, own)], ([given]) =>
					given.kind === "none" ? deny(given.denial.text, given.denial.message) : ALLOWED[given.kind],
				);
			},
		},
	);
});

/** How long after a read that failed the file is read again, while someone follows it. */
const RETRY_MS = 10_000;

/** Whether `a` and `b` say the same of the disk. */
function sameDisk(a: OnDisk, b: OnDisk): boolean {
	if (a.kind === "text" && b.kind === "text") return a.version === b.version;
	if (a.kind === "failed" && b.kind === "failed") return a.details === b.details;
	if (a.kind === "unsupported" && b.kind === "unsupported") return a.why === b.why && a.size === b.size;
	return a.kind === "missing" && b.kind === "missing";
}

const ALLOWED: Record<EditorAccess, Admission<{ access: EditorAccess }>> = {
	use: allow({ access: "use" }),
	read: allow({ access: "read" }),
};

const NOT_A_PERSON: Admission<never> = deny("editor: the editor is for people; agents edit with their tools");
