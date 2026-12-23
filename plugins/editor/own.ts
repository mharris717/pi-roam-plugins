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
		 * otherwise. Needs Use on the machine.
		 */
		save: method(obj({ text: str({ max: FILES_TEXT_MAX }), base: opt(FileVersion) }), Saved),
	},
});
