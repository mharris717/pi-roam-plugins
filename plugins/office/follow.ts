// A file shown in a viewer, followed as it is written again: the File pane itself follows only uploads. The file's time
// and size are looked at on a clock, first before the viewer reads it, so that no write falls between the two. A viewer is
// told a file's path, not its machine: the file's own download address names both.

import { checkValue, lastName, parentPath, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { FileShown, Files } from "@earendil-works/pi-roam/v1/files";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import type { ViewedFile } from "@earendil-works/pi-roam/v1/web/files";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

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

/** How long the first reading waits for the first look, in milliseconds. */
const WAIT_MOST = 1500;

const NOTHING = [] as const;

/** A file as it stands on its machine: another object for each writing. */
export type Written = { readonly stamp: string | undefined };

/** A file whose time and size aren't known (yet). */
const UNKNOWN: Written = { stamp: undefined };

export type Followed = {
	/** What to read: another object each time the file has to be read (again), `undefined` until the first. */
	readonly written: Written | undefined;
	/** Says that reading it failed on the way: the next look has it read again. */
	readonly missed: () => void;
};

/** Follows `file` on its machine while the caller shows. */
export function useFollowed(file: ViewedFile): Followed {
	const { overlap } = useAction();
	const { path } = file;
	const [place, setPlace] = useState<Place>();
	const [written, setWritten] = useState<Written>();
	const files = useHeld(Files, place, NOTHING);
	const shown = useHeld(FileShown, place === undefined ? undefined : { ...place, path }, NOTHING);
	const seen = useRef<string>(undefined);
	const looking = useRef(false);
	/** Lets the reading start without a look. */
	const unknown = useCallback(() => setWritten((now) => now ?? UNKNOWN), []);
	const locate = useEffectEvent(async () => {
		const answer = await overlap((ctx) => file.url("once", ctx));
		if (answer.kind !== "done") return;
		const found = placeOf(answer.value);
		if (found === undefined) unknown();
		else setPlace(found);
	});
	const look = useEffectEvent(async () => {
		if (files.kind !== "ready") return;
		const answer = await overlap((ctx) =>
			files.held.plain.entry({ folder: parentPath(path)!, name: lastName(path) }, ctx),
		);
		// A file gone for a moment, or a machine that doesn't answer: what shows stays.
		if (answer.kind !== "done" || answer.value.kind === "absent") return;
		const { modified, size } = answer.value.entry;
		const stamp = `${modified}/${size}`;
		if (seen.current === stamp) return;
		const again = seen.current !== undefined;
		seen.current = stamp;
		setWritten({ stamp });
		// The pane's own facts, such as the size at its foot; a file opened through a link has them under another path.
		if (again && shown.kind === "ready") await overlap((ctx) => shown.held.plain.refresh({}, ctx));
	});
	const step = useEffectEvent(async () => {
		// One at a time: a slow machine is not asked again before it answered.
		if (looking.current) return;
		looking.current = true;
		try {
			await (place === undefined ? locate() : look());
		} finally {
			looking.current = false;
		}
	});
	const { kind } = files;
	const known = place !== undefined;
	// Once per place: the pane mounts a viewer anew for another file.
	useEffect(() => {
		if (known && kind !== "ready") {
			if (kind !== "loading") unknown();
			return;
		}
		void step();
		const timer = setInterval(() => {
			if (document.visibilityState === "visible") void step();
		}, LOOK_EVERY);
		return () => clearInterval(timer);
	}, [known, kind, unknown]);
	useEffect(() => {
		const timer = setTimeout(unknown, WAIT_MOST);
		return () => clearTimeout(timer);
	}, [unknown]);
	const missed = useCallback(() => {
		seen.current = undefined;
	}, []);
	return { written, missed };
}
