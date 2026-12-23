// Taking a Dream back: every file it wrote, made or removed goes back to what it was, unless someone changed it since.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { Changes } from "./book.ts";
import { NoteChanged, type NotesFolder } from "./notes-folder.ts";

/** Takes `changes` back in `folder`; answers the paths left as they are, changed since. */
export async function takeBack(
	folder: NotesFolder,
	{ stamp, files }: Omit<Changes, "at">,
	context: Context,
): Promise<string[]> {
	const kept: string[] = [];
	for (const { path, revision, before } of files) {
		try {
			// Each checks that the file is still the one the Dream left.
			if (before) await folder.write(path, await folder.backedUp(path, stamp, context), revision, context);
			else if (revision !== null) await folder.remove(path, revision, context);
		} catch (error) {
			if (!(error instanceof NoteChanged)) throw error;
			kept.push(path);
		}
	}
	return kept;
}
