// The wire contract between `rcarmo.editor`'s web and server facets. Not exported from `package.json`.
//
// `EditedFile` is one file of one machine as a person reaches it from a workspace: its text on disk, followed (an
// agent's edit shows as it lands), and a save that names the version it was made from. A save made from any other
// version than the one on disk writes nothing and answers what is there, so no change is ever silently overwritten.

import {
	int,
	lit,
	MessageSchema,
	method,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
	WorkspaceId,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { FILES_TEXT_MAX, FilePath } from "@earendil-works/pi-roam/v1/files";
import { editorPlugin } from "./plugin.ts";

/** A version of a file: the SHA-256 of its bytes, in hex. */
export const FileVersion = str({ pattern: "^[0-9a-f]{64}$" });

/** What is on disk now: the file's text with its version, nothing, or a file or a failure the editor can't open. */
export const OnDisk = union([
	obj({ kind: lit("text"), text: str(), version: FileVersion }),
	obj({ kind: lit("missing") }),
	obj({ kind: lit("unsupported"), why: oneOf("tooLarge", "notText"), size: int({ min: 0 }) }),
	obj({ kind: lit("failed"), message: opt(MessageSchema), details: str() }),
]);

export type OnDisk = Static<typeof OnDisk>;

/** What a save did: written (the version now on disk), or nothing, because the file isn't the version it names. */
export const Saved = union([
	obj({ kind: lit("saved"), version: FileVersion }),
	obj({ kind: lit("conflict"), disk: OnDisk }),
]);

export type Saved = Static<typeof Saved>;

/** What a person may do with the file: save it (Use on the machine), or only read it. */
export const EditorAccess = oneOf("use", "read");

export type EditorAccess = Static<typeof EditorAccess>;

/**
 * The longest text one call carries: the page's link to the server closes at a message over 1 MiB, and a character takes
 * up to six bytes in one (`\u0001`). A longer text goes in parts.
 */
export const PART_MAX = 128 * 1024;

/** How many parts go before a save: with the save's own text, they hold the largest file. */
export const PARTS_MAX = FILES_TEXT_MAX / PART_MAX - 1;

/** Names the parts of one save: the page makes a new one for each. */
const UploadId = str({ pattern: "^[0-9a-f-]{36}$" });

/** One file as the editor opens it (see the file's head). */
export const EditedFile = editorPlugin.remote("file", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId, path: FilePath },
	hostAddress: () => Server(),
	admission: obj({ access: EditorAccess }),
	state: { access: EditorAccess, disk: whileFollowed(OnDisk) },
	methods: {
		/**
		 * Writes `text` if the file on disk is version `base` (left out: if there is no file), and answers a conflict
		 * otherwise. The parts sent before it as `upload`, if any, come first in the text. Needs Use on the machine.
		 */
		save: method(obj({ text: str({ max: PART_MAX }), base: opt(FileVersion), upload: opt(UploadId) }), Saved),
		/** Keeps part `index` (from 0, in order) of the text save `upload` will write. Needs Use on the machine. */
		part: method(
			obj({ upload: UploadId, index: int({ min: 0, max: PARTS_MAX - 1 }), text: str({ max: PART_MAX }) }),
			obj({}),
		),
	},
});
