// Where a viewed file is: its workspace and machine. The File pane gives its viewers a file's path and addresses only
// (`ViewedFile`), so the place is read from the file's download address, whose path names it:
// `/x/pi.files/download/<workspace>/<machine>/<path…>`. The server checks the person's access to that place itself.

import { checkValue, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";

/** A file's workspace and machine. */
export type FilePlace = { readonly workspace: WorkspaceId; readonly machine: MachineId };

/** The place download address `url` names, `undefined` for an address of another shape. */
export function placeOfDownload(url: string): FilePlace | undefined {
	const segments = new URL(url, "http://pi.invalid").pathname.split("/");
	const at = segments.indexOf("download");
	if (at < 0 || segments.length < at + 4) return undefined;
	const [workspace, machine] = segments.slice(at + 1, at + 3).map(decodeURIComponent);
	if (checkValue(WorkspaceId, workspace) !== undefined || checkValue(MachineId, machine) !== undefined)
		return undefined;
	// Both checked against their brands' schemas just now.
	return { workspace: workspace as WorkspaceId, machine: machine as MachineId };
}
