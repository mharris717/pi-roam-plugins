// A mailbox's IMAP account (`account.ts`): one connection for each thing asked. New mail is read from a folder opened
// read-only and unmarked (`imap-client.ts`), so a check changes nothing on the server.

import {
	CHECK_MAX,
	FIRST_CHECK,
	type FlagChange,
	type FoundMail,
	type MailAccount,
	type MailCursor,
	type NewMailTo,
	NotThere,
	roleNamed,
	takeEach,
} from "./account.ts";
import { type ImapSettings, MESSAGE_BYTES_MAX, type ServerFolder, type ServerSearch } from "./contract.ts";
import { parseHead } from "./eml.ts";
import { ImapClient, type Piece } from "./imap-client.ts";

/** The special uses (RFC 6154) a folder's attributes name. */
const ROLES: Readonly<Record<string, ServerFolder["role"]>> = {
	"\\drafts": "drafts",
	"\\sent": "sent",
	"\\archive": "archive",
	"\\all": "archive",
	"\\junk": "junk",
	"\\trash": "trash",
};

/** The account of `settings`; what it does ends when `signal` aborts. */
export function imapAccount(settings: ImapSettings, password: string, signal?: AbortSignal): MailAccount {
	const signedIn = async <T>(use: (client: ImapClient) => Promise<T>): Promise<T> => {
		const client = await ImapClient.signIn(settings, password, MESSAGE_BYTES_MAX, signal);
		try {
			const result = await use(client);
			await client.end();
			return result;
		} finally {
			client.close();
		}
	};
	/** Runs `use` in every folder that `refs` name, each opened to change. */
	const inFolders = (
		refs: readonly string[],
		use: (client: ImapClient, folder: string, uids: number[]) => Promise<void>,
	) =>
		signedIn(async (client) => {
			for (const [folder, { validity, uids }] of byFolder(refs)) {
				if ((await client.open(folder, "change")).validity !== validity) throw new NotThere();
				await use(client, folder, uids);
			}
		});

	return {
		test: () => signedIn((client) => client.open(settings.folder)).then(() => {}),
		fetchNew: (cursor, on) =>
			fetchNew(
				() => ImapClient.signIn(settings, password, MESSAGE_BYTES_MAX, signal),
				settings.folder,
				cursor,
				on,
				signal,
			),
		folders: () => signedIn(foldersOf),
		search: (asked) => signedIn((client) => search(client, asked.folder ?? settings.folder, asked)),
		fetch: (ref) =>
			signedIn(async (client) => {
				const { validity, uid, folder } = placeOf(ref);
				if ((await client.open(folder)).validity !== validity) return undefined;
				const [head] = await client.list([uid]);
				if (head === undefined) return undefined;
				if (head.size > MESSAGE_BYTES_MAX) throw new Error("The message is over 25 MiB");
				const raw = await client.body(uid);
				return raw === undefined ? undefined : { raw, receivedAt: head.receivedAt, ref };
			}),
		flag: (refs, { read, flagged }: FlagChange) =>
			inFolders(refs, async (client, _folder, uids) => {
				if (read !== undefined) await client.flag(uids, "\\Seen", read);
				if (flagged !== undefined) await client.flag(uids, "\\Flagged", flagged);
			}),
		move: (refs, folder, moved) =>
			inFolders(refs, async (client, from, uids) => {
				const { validity, to } = await client.move(uids, folder);
				for (const ref of refs) {
					const place = placeOf(ref);
					if (place.folder !== from) continue;
					const uid = to.get(place.uid) ?? 0;
					moved(ref, uid > 0 ? refOf(folder, validity, uid) : "");
				}
			}),
		putDraft: (raw) =>
			signedIn(async (client) => {
				const drafts = (await foldersOf(client)).find(({ role }) => role === "drafts");
				if (drafts === undefined) throw new Error("This account has no Drafts folder");
				await client.appendDraft(drafts.id, raw);
			}),
	};
}

function refOf(folder: string, validity: string, uid: number): string {
	return `imap:${validity}:${uid}:${folder}`;
}

/** Where message `ref` is. */
function placeOf(ref: string): { readonly validity: string; readonly uid: number; readonly folder: string } {
	const [, validity, uid, folder] = /^imap:(\d+):(\d+):(.+)$/s.exec(ref) ?? [];
	if (validity === undefined || uid === undefined || folder === undefined) throw new NotThere();
	return { validity, uid: Number(uid), folder };
}

function byFolder(refs: readonly string[]) {
	const folders = new Map<string, { readonly validity: string; readonly uids: number[] }>();
	for (const { folder, validity, uid } of refs.map(placeOf)) {
		const one = folders.get(folder) ?? { validity, uids: [] };
		if (one.validity !== validity) throw new NotThere();
		one.uids.push(uid);
		folders.set(folder, one);
	}
	return folders;
}

async function foldersOf(client: ImapClient): Promise<ServerFolder[]> {
	const listed = await client.folders();
	const folders = listed.map(({ path, attributes }): ServerFolder => {
		const special = [...attributes].map((attribute) => ROLES[attribute]).find((role) => role !== undefined);
		return { id: path, name: path, role: path.toUpperCase() === "INBOX" ? "inbox" : (special ?? "") };
	});
	// A server that names no folder's use: by its name, where nothing has that use yet.
	const named = folders.map((folder) => {
		if (folder.role !== "") return folder;
		const role = roleNamed(folder.name);
		return folders.some((other) => other.role === role) ? folder : { ...folder, role };
	});
	// Servers list the inbox wherever they like; people look for it first.
	return named.sort((a, b) => Number(b.role === "inbox") - Number(a.role === "inbox"));
}

/** `name` and its value: quoted where that is enough, else as a literal. */
function asked(name: string, value: string | undefined): Piece[] {
	const text = (value ?? "").trim();
	if (text === "") return [];
	return /^[\x20-\x7e]*$/.test(text) ? [`${name} "${text.replace(/["\\]/g, "\\$&")}"`] : [name, { literal: text }];
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

/** `2026-12-23` as IMAP writes a day. */
function dayOf(day: string): string {
	const [year, month, date] = day.split("-");
	return `${Number(date)}-${MONTHS[Number(month) - 1] ?? "Jan"}-${year}`;
}

async function search(
	client: ImapClient,
	folder: string,
	{ query, from, to, subject, since, before, unread, flagged, limit, after }: ServerSearch,
): Promise<{ rows: FoundMail[]; next: string }> {
	const { validity } = await client.open(folder);
	const [, seen, last] = /^(\d+):(\d+)$/.exec(after ?? "") ?? [];
	if (after !== undefined && seen !== validity) throw new NotThere();
	if (last !== undefined && Number(last) <= 1) return { rows: [], next: "" };
	const uids = await client.search([
		last === undefined ? "ALL" : `UID 1:${Number(last) - 1}`,
		...(query ?? "")
			.split(/\s+/)
			.filter(Boolean)
			.flatMap((word) => asked("TEXT", word)),
		...asked("FROM", from),
		...asked("TO", to),
		...asked("SUBJECT", subject),
		...(since === undefined ? [] : [`SINCE ${dayOf(since)}`]),
		...(before === undefined ? [] : [`BEFORE ${dayOf(before)}`]),
		...(unread === undefined ? [] : [unread ? "UNSEEN" : "SEEN"]),
		...(flagged === undefined ? [] : [flagged ? "FLAGGED" : "UNFLAGGED"]),
	]);
	const page = uids.slice(0, limit);
	const rows: FoundMail[] = [];
	for (const { uid, flags, head, receivedAt } of await client.list(page)) {
		rows.push({
			ref: refOf(folder, validity, uid),
			...(await parseHead(head)),
			receivedAt: receivedAt ?? 0,
			unread: !flags.has("\\seen"),
			flagged: flags.has("\\flagged"),
		});
	}
	return { rows, next: uids.length > limit ? `${validity}:${page.at(-1)}` : "" };
}

async function fetchNew(
	signIn: () => Promise<ImapClient>,
	folder: string,
	cursor: MailCursor | undefined,
	on: NewMailTo,
	signal: AbortSignal | undefined,
): Promise<{ readonly skipped: number }> {
	let client = await signIn();
	try {
		const opened = await client.open(folder);
		const { validity } = opened;
		const known = cursor?.validity === validity;
		const heads = known
			? (await client.since(cursor.uid)).slice(0, CHECK_MAX)
			: await client.newest(opened, FIRST_CHECK);
		let broken = false;
		const result = await takeEach(heads, {
			get: async ({ uid, size }) => {
				if (size > MESSAGE_BYTES_MAX) return undefined;
				if (broken) {
					// A message can break the connection it came on: the next one gets its own.
					client.close();
					client = await signIn();
					if ((await client.open(folder)).validity !== validity) throw new NotThere();
					broken = false;
				}
				broken = true;
				const raw = (await client.body(uid)) ?? null;
				broken = false;
				return raw;
			},
			keep: ({ uid, receivedAt }, raw) => on.keep({ raw, receivedAt, ref: refOf(folder, validity, uid) }),
			passed: ({ uid }) => on.advanced({ validity, uid }),
			signal,
		});
		// An empty folder is read too: what comes next is new.
		if (heads.length === 0 && !known) await on.advanced({ validity, uid: 0 });
		await client.end();
		return result;
	} finally {
		client.close();
	}
}
