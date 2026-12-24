// The sessions a Dream reads, as the server: the ones below the notes' place that the person it runs for may read and
// that everyone at the place could be let in on. A private session, or one in a private place on the way, is left out
// also for its own maker: the notes are read by everyone with Read on them.

import {
	type Ctx,
	callerKeyOf,
	type EpochMs,
	epochOf,
	type Host,
	idOf,
	NO_TIME,
	type PersonId,
	type PiRoamPrincipal,
	SelectionList,
	type SelectionRow,
	type SessionId,
	sessionOf,
	type ThingId,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { drawnInput, INPUT_ENTRY, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { type NotesId, NotesKind } from "./contract.ts";
import { cutTo } from "./notes.ts";
import { dreamPlugin } from "./plugin.ts";

/** The sessions below a place, in id order. */
export const SessionsBelow = dreamPlugin.selection("sessions-below", {
	kinds: [SessionWorkspace],
	depth: "everything",
	sort: [],
});

/** Every notes thing of the Pi, for the nightly round. */
export const EveryNotes = dreamPlugin.selection("every-notes", { kinds: [NotesKind], depth: "everything", sort: [] });

type ServerCtx = Ctx<PiRoamPrincipal>;

/** Every row of `selection` under `workspace`, as the server. */
async function rowsOf(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	selection: typeof SessionsBelow | typeof EveryNotes,
	workspace: WorkspaceId,
	ctx: ServerCtx,
): Promise<SelectionRow[]> {
	return host.root(async (root) => {
		// A screen of its own per walk: two walks never share a window.
		const screen = dreamPlugin.id(`walk-${crypto.randomUUID()}`);
		const walk = await root.get(SelectionList, { screen, selection: selection.name, workspace });
		const followed = await walk.list.watch(root);
		followed.start(async () => {});
		try {
			while (walk.list.value.moreAfter) await walk.more(root);
			return [...walk.list.value.rows];
		} finally {
			await followed.stop();
		}
	}, ctx);
}

/** Every notes thing and the workspace it lives in. */
export async function everyNotes(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	pi: WorkspaceId,
	ctx: ServerCtx,
): Promise<{ readonly notes: NotesId; readonly workspace: WorkspaceId }[]> {
	return (await rowsOf(host, EveryNotes, pi, ctx)).flatMap(({ row, kind, parent }) => {
		const notes = idOf(NotesKind, { thing: row as ThingId, kind, implements: kind });
		return notes === undefined ? [] : [{ notes, workspace: parent }];
	});
}

export interface SessionBelow {
	readonly session: SessionId;
	readonly touchedAt: EpochMs;
	readonly main: Main;
}
type Main = NonNullable<ReturnType<typeof mainOf>>;

function mainOf(row: SelectionRow) {
	return row.summary === null ? undefined : (row.summary as SessionSummary).main;
}

/** The sessions below `workspace` that person `person` may read and that no Private place on the way holds back. */
export async function readableSessions(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	workspace: WorkspaceId,
	person: PersonId,
	touchedAfter: number,
	ctx: ServerCtx,
): Promise<SessionBelow[]> {
	const readable: SessionBelow[] = [];
	/** Whether each place is open all the way up to `workspace`. */
	const open = new Map<WorkspaceId, Promise<boolean>>([[workspace, Promise.resolve(true)]]);
	const isOpen = (place: WorkspaceId): Promise<boolean> => {
		let answer = open.get(place);
		if (answer === undefined) {
			answer = (async () => {
				const info = (await ctx.get(Workspace, { workspace: place })).info.value;
				return info.present && !info.private && info.parent !== null && (await isOpen(info.parent));
			})();
			open.set(place, answer);
		}
		return answer;
	};
	for (const row of await rowsOf(host, SessionsBelow, workspace, ctx)) {
		const main = mainOf(row);
		if (main === undefined || row.touchedAt <= touchedAfter) continue;
		const place = row.row as WorkspaceId;
		if (!(await isOpen(place))) continue;
		const session = sessionOf(place);
		const access = await ctx.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
		if (access.answer.value?.ticks.includes("read") !== true) continue;
		readable.push({ session, touchedAt: row.touchedAt, main });
	}
	return readable;
}

/** What was said in a session since a time. */
export interface Said {
	readonly text: string;
	/** The newest message's time; `NO_TIME`: nothing was said. */
	readonly through: EpochMs;
	readonly cut: boolean;
}

/** The longest one message is quoted. */
const MESSAGE_CHARS = 8_000;

/** The entry kinds of what people write in other services, which come as a plugin's input. */
const RELAYED: ReadonlySet<string> = new Set(["rcarmo.telegram.message"]);

/** The longest one automatic message is quoted: a goal starts many turns with much the same words. */
const AUTOMATIC_CHARS = 1_000;

/**
 * Reads what people and the agent said in a session's main conversation after `since`, the newest `max` characters, and
 * what other plugins had the agent do (a scheduled prompt, a goal's turn), without which its answers say little.
 */
export async function saidSince(
	{ session, main }: Pick<SessionBelow, "session" | "main">,
	since: number,
	max: number,
	ctx: ServerCtx,
): Promise<Said> {
	const feed = await ctx.get(AgentConversation, { session, conversation: main });
	const read = feed.entries;
	if (read === undefined) return { text: "", through: NO_TIME, cut: false };
	const said: string[] = [];
	let left = max;
	let through: EpochMs = NO_TIME;
	let maxEntry: EntryRecord["id"] | undefined;
	for (;;) {
		const page = await read({ order: "descending", limit: 50, ...(maxEntry === undefined ? {} : { maxEntry }) }, ctx);
		// A page comes newest last, whichever end it was read from.
		const items = page.items as EntryRecord[];
		for (const entry of items.toReversed()) {
			const message = messageOf(entry);
			if (message === undefined) continue;
			if (message.at <= since) return { text: said.reverse().join("\n\n"), through, cut: false };
			// What nobody answered is no news: a schedule goes on by itself.
			if (message.role !== "Automatic" && message.at > through) through = message.at;
			const text = `[${stamp(message.at)}] ${message.role}:\n${message.text}`;
			if (text.length > left && message.role === "Automatic") continue;
			if (text.length > left) return { text: said.reverse().join("\n\n"), through, cut: true };
			left -= text.length + 2;
			said.push(text);
		}
		const oldest = items[0]?.id;
		if (oldest === undefined || oldest <= 1 || !page.more) {
			return { text: said.reverse().join("\n\n"), through, cut: false };
		}
		maxEntry = (oldest - 1) as EntryRecord["id"];
	}
}

function shortened(text: string, max: number): string {
	return text.length <= max ? text : `${cutTo(text, max)}\n[the rest of this message is left out]`;
}

function stamp(at: EpochMs): string {
	return `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * What an entry says, when a person or the agent said it in words, or a plugin did in an input of its own: no tool
 * calls, no thinking, no system entries.
 */
function messageOf(
	entry: EntryRecord,
): { role: "Person" | "Agent" | "Automatic"; at: EpochMs; text: string } | undefined {
	const message = entry.model?.[0];
	if (message?.role !== "user" && message?.role !== "assistant") return undefined;
	const byPlugin = drawnInput(entry)?.author.kind === "plugin";
	const automatic = byPlugin && !RELAYED.has(entry.kind);
	const input = entry.kind === INPUT_ENTRY || byPlugin;
	if (message.role === "user" ? !input && entry.kind !== "pi.user" : entry.kind !== "pi.assistant") return undefined;
	const content =
		message.role === "user" && input && typeof message.content !== "string"
			? saidParts(message.content, entry)
			: message.content;
	const text =
		typeof content === "string"
			? content
			: content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");
	if (text.trim() === "") return undefined;
	return {
		role: automatic ? "Automatic" : message.role === "user" ? "Person" : "Agent",
		at: epochOf(message.timestamp),
		text: shortened(text.trim(), automatic ? AUTOMATIC_CHARS : MESSAGE_CHARS),
	};
}
