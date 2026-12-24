// A file shown in a viewer, followed as it is written again: the File pane itself follows only uploads. The file's time
// and size are looked at on a clock, and a change has the pane read the file's facts anew, which hands the viewers a new
// `ViewedFile`. A viewer is told a file's path, not its machine: the file's own download address names both.

import { checkValue, lastName, parentPath, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { FileShown, Files } from "@earendil-works/pi-roam/v1/files";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import type { ViewedFile } from "@earendil-works/pi-roam/v1/web/files";
import { useEffect, useEffectEvent, useRef, useState } from "react";

/** How often the file is looked at while the page shows, in milliseconds. */
export const LOOK_EVERY = 2000;

type Place = { readonly workspace: WorkspaceId; readonly machine: MachineId };

/** The place download address `url` names, `undefined` for an address of another shape. */
export function placeOf(url: string): Place | undefined {
	const [workspace, machine, file] = (/^\/x\/pi\.files\/download\/([^?#]+)/.exec(url)?.[1] ?? "")
		.split("/")
		.map(decodeURIComponent);
	if (file === undefined || checkValue(WorkspaceId, workspace) !== undefined) return undefined;
	if (checkValue(MachineId, machine) !== undefined) return undefined;
	return { workspace: workspace as WorkspaceId, machine: machine as MachineId };
}

const NOTHING = [] as const;

/** Has the File pane read `file` again after each change of it on its machine, while the caller shows. */
export function useFollowed(file: ViewedFile): void {
	const { overlap } = useAction();
	const [place, setPlace] = useState<Place>();
	const { path } = file;
	const files = useHeld(Files, place, NOTHING);
	const shown = useHeld(FileShown, place === undefined ? undefined : { ...place, path }, NOTHING);
	const seen = useRef<string>(undefined);
	const locate = useEffectEvent(async (gone: () => boolean) => {
		const answer = await overlap((ctx) => file.url("once", ctx));
		if (!gone() && answer.kind === "done") setPlace(placeOf(answer.value));
	});
	const look = useEffectEvent(async () => {
		if (files.kind !== "ready" || shown.kind !== "ready") return;
		const answer = await overlap((ctx) =>
			files.held.plain.entry({ folder: parentPath(path)!, name: lastName(path) }, ctx),
		);
		// A file gone for a moment, or a machine that doesn't answer: what shows stays.
		if (answer.kind !== "done" || answer.value.kind === "absent") return;
		const { modified, size } = answer.value.entry;
		const stamp = `${modified}/${size}`;
		const before = seen.current;
		seen.current = stamp;
		if (before !== undefined && before !== stamp) await overlap((ctx) => shown.held.plain.refresh({}, ctx));
	});
	// Once per mount: the pane mounts a viewer anew for another file.
	useEffect(() => {
		let left = false;
		void locate(() => left);
		return () => {
			left = true;
		};
	}, []);
	const ready = files.kind === "ready" && shown.kind === "ready";
	useEffect(() => {
		if (!ready) return;
		void look();
		const timer = setInterval(() => {
			if (document.visibilityState === "visible") void look();
		}, LOOK_EVERY);
		return () => clearInterval(timer);
	}, [ready]);
}
