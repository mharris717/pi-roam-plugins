// A viewed file read and written through Pi Roam's `Files`, as the reader: the server checks every path and every tick.
// A viewer is told a file's path, not its machine; the file's own download address names both, so they are read there.

import { type Context, checkValue, lastName, parentPath, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { Files } from "@earendil-works/pi-roam/v1/files";
import type { Held } from "@earendil-works/pi-roam/v1/web";
import type { FilePort } from "./sync.ts";

/** Where a file is: the params of its `Files`. */
export type FilePlace = { readonly workspace: WorkspaceId; readonly machine: MachineId };

/** The place download address `url` names, `undefined` for an address of another shape. */
export function placeOf(url: string): FilePlace | undefined {
	const [workspace, machine, file] = (/^\/x\/pi\.files\/download\/([^?#]+)/.exec(url)?.[1] ?? "")
		.split("/")
		.map(decodeURIComponent);
	if (file === undefined || checkValue(WorkspaceId, workspace) !== undefined) return undefined;
	if (checkValue(MachineId, machine) !== undefined) return undefined;
	return { workspace: workspace as WorkspaceId, machine: machine as MachineId };
}

/** Runs a call of `Files` and answers its value, or throws its refusal in the reader's words. */
export type Call = <T>(call: (ctx: Context) => Promise<T>) => Promise<T>;

/** File `path` of `held` as the sync reads and writes it; `refused` says why a transfer went wrong. */
export function filePort(held: Held<typeof Files>, path: string, call: Call, refused: () => string): FilePort {
	const files = held.plain;
	const folder = parentPath(path)!;
	const name = lastName(path);
	return {
		stamp: () =>
			call(async (ctx) => {
				const found = await files.entry({ folder, name }, ctx);
				return found.kind === "absent" ? undefined : `${found.entry.modified}/${found.entry.size}`;
			}),
		read: () =>
			call(async (ctx) => {
				const content = await files.read({ path }, ctx);
				if (content.kind === "text") return content.text;
				// Past what `read` answers: its bytes.
				const { url } = await files.download({ path, lasts: "once" }, ctx);
				const response = await fetch(url, { signal: ctx.abortSignal });
				if (!response.ok) throw new Error(refused());
				return await response.text();
			}),
		writer: async () => {
			const { url } = await call((ctx) => files.upload({ folder, name }, ctx));
			return (text) =>
				call(async (ctx) => {
					const response = await fetch(url, { method: "PUT", body: text, signal: ctx.abortSignal });
					if (!response.ok) throw new Error(refused());
				});
		},
	};
}
