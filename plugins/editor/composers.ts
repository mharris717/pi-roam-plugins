// The message fields on the page, by session, so the editor can put what the person selected into the one of the
// session its file is open in. A plugin's file view isn't given the composer; a composer part is, so an invisible part
// (`ComposerLink`, `web.tsx`) keeps each one's way to insert here while it is mounted.

import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";

/** Puts `text` into a message field at its caret. */
export type InsertText = (text: string) => void;

const COMPOSERS = new Map<string, InsertText[]>();
const listeners = new Set<() => void>();

/** Offers `insert` as a message field of `session`, until the returned function is called. */
export function offerComposer(session: SessionId, insert: InsertText): () => void {
	const offered = COMPOSERS.get(session) ?? [];
	COMPOSERS.set(session, [...offered, insert]);
	for (const changed of listeners) changed();
	return () => {
		const left = (COMPOSERS.get(session) ?? []).filter((each) => each !== insert);
		if (left.length === 0) COMPOSERS.delete(session);
		else COMPOSERS.set(session, left);
		for (const changed of listeners) changed();
	};
}

/** The message field of the session at `workspace`: the first mounted (its main conversation's), if any shows. */
export function composerOf(workspace: WorkspaceId): InsertText | undefined {
	return COMPOSERS.get(workspace)?.[0];
}

/** Calls `changed` when a message field comes or goes. */
export function onComposers(changed: () => void): () => void {
	listeners.add(changed);
	return () => listeners.delete(changed);
}

/** What the person selected: its lines (1-based, both included) and its text; none selected: only the file is named. */
export type Excerpt = { readonly from: number; readonly to: number; readonly text: string };

/** The longest selection quoted whole; the agent reads a longer one from the file by its lines. */
const QUOTED_MAX = 20_000;

/** The text naming file `path` in a message, with `excerpt` quoted as code. */
export function reference(path: string, excerpt: Excerpt | undefined): string {
	if (excerpt === undefined) return `\`${path}\` `;
	const { from, to, text } = excerpt;
	const where = `\`${path}\` ${from === to ? `line ${from}` : `lines ${from}-${to}`}`;
	if (text.length > QUOTED_MAX) return `${where} `;
	// A fence longer than any run of backticks in the text, so the text can't end it.
	const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
	const fence = "`".repeat(Math.max(3, longest + 1));
	const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? "";
	return `${where}:\n${fence}${extension}\n${text.replace(/\n$/, "")}\n${fence}\n`;
}
