// What a mailbox does in the mail account it reads, whichever kind it is: IMAP (`imap.ts`) or Microsoft 365 (`m365.ts`).

import type { MailAddress, ServerFolder, ServerSearch } from "./contract.ts";

/**
 * How far new mail was read. IMAP: the folder's UIDVALIDITY (a new one starts over) and the last UID. Microsoft 365: the
 * last message's moment in `uid`, and the messages of that very moment in `validity`.
 */
export type MailCursor = { readonly validity: string; readonly uid: number };

/** The newest messages a first check brings; later checks bring everything since. */
export const FIRST_CHECK = 50;
/** The most messages one check brings; the next goes on from there. */
export const CHECK_MAX = 200;

/** A message a search found. */
export type FoundMail = {
	readonly ref: string;
	readonly from: MailAddress;
	readonly subject: string;
	readonly receivedAt: number;
	readonly unread: boolean;
	readonly flagged: boolean;
};

/** A message read whole. */
export type FetchedMail = { readonly raw: Uint8Array; readonly receivedAt: number | undefined; readonly ref: string };

/** What a check hands over: each message, and the cursor after each, so one cut short goes on where it stopped. */
export type NewMailTo = {
	readonly keep: (mail: FetchedMail) => Promise<void>;
	readonly advanced: (cursor: MailCursor) => Promise<void>;
};

/** A mail account. Searching and reading mark nothing; `flag`, `move` and `putDraft` alone change it. */
export type MailAccount = {
	/** Signs in and opens the folder new mail is read from. */
	readonly test: () => Promise<void>;
	/** Hands over every message since `cursor`, the oldest first; one above the size limit is passed over (`skipped`). */
	readonly fetchNew: (cursor: MailCursor | undefined, on: NewMailTo) => Promise<{ readonly skipped: number }>;
	readonly folders: () => Promise<ServerFolder[]>;
	/** A page of `asked`, the newest first; `next` (`""`: no more) goes on after it. */
	readonly search: (asked: ServerSearch) => Promise<{ readonly rows: FoundMail[]; readonly next: string }>;
	/** Message `ref`; `undefined` when it is no longer there. */
	readonly fetch: (ref: string) => Promise<FetchedMail | undefined>;
	readonly flag: (refs: readonly string[], change: FlagChange) => Promise<void>;
	/** Says of each message, as soon as it is in `folder`, its ref there (`""`: the server told none). */
	readonly move: (refs: readonly string[], folder: string, moved: (from: string, to: string) => void) => Promise<void>;
	/** Puts message `raw` in the account's Drafts folder. */
	readonly putDraft: (raw: Buffer) => Promise<void>;
};

/** What `flag` changes; left out, it stays. */
export type FlagChange = { readonly read?: boolean | undefined; readonly flagged?: boolean | undefined };

/** Thrown for a message, or a folder, that is no longer in the account. */
export class NotThere extends Error {}

/** Thrown when the server refuses the password or the sign-in itself: trying again by itself could lock the account. */
export class SignInRefused extends Error {}

/** Downloads failing in a row that say the account, not the messages, is at fault. */
const FAILURES_MAX = 3;

/**
 * Hands over each of `found` in its order: `get` answers a message's bytes, `undefined` for one too large, `null` for
 * one that is gone. One whose download fails is tried again once a later one downloads, and passed over if it fails then
 * too: the fault is its own, and it holds up no other. Where none does, the failure is thrown, and the next check starts there again.
 */
export async function takeEach<T>(
	found: readonly T[],
	{
		get,
		keep,
		passed,
		signal,
	}: {
		readonly get: (one: T) => Promise<Uint8Array | undefined | null>;
		readonly keep: (one: T, raw: Uint8Array) => Promise<void>;
		readonly passed: (one: T) => Promise<void>;
		readonly signal: AbortSignal | undefined;
	},
): Promise<{ readonly skipped: number }> {
	let skipped = 0;
	const settle = async (one: T, raw: Uint8Array | undefined | null) => {
		if (raw === undefined) skipped += 1;
		else if (raw !== null) await keep(one, raw);
		await passed(one);
	};
	/** The first that failed, and those after it that did not show that downloads work. */
	let held: { readonly error: unknown; readonly ones: T[]; failures: number } | undefined;
	for (const one of found) {
		signal?.throwIfAborted();
		let raw: Uint8Array | undefined | null;
		try {
			raw = await get(one);
		} catch (error) {
			signal?.throwIfAborted();
			if (error instanceof SignInRefused) throw error;
			held ??= { error, ones: [], failures: 0 };
			held.ones.push(one);
			held.failures += 1;
			if (held.failures >= FAILURES_MAX) throw held.error;
			continue;
		}
		if (held !== undefined) {
			if (raw === undefined || raw === null) {
				held.ones.push(one);
				continue;
			}
			const { ones } = held;
			held = undefined;
			// Downloads work, so what failed may have met a fault of the network: each gets a second try.
			for (const before of ones) {
				const again = await get(before).catch((error: unknown) => {
					signal?.throwIfAborted();
					if (error instanceof SignInRefused) throw error;
					return undefined;
				});
				await settle(before, again);
			}
		}
		await settle(one, raw);
	}
	if (held !== undefined) throw held.error;
	return { skipped };
}

/** Folders the servers name for a purpose, by the names they commonly have. */
const NAMED: readonly (readonly [ServerFolder["role"], RegExp])[] = [
	["inbox", /^inbox$/i],
	["drafts", /^drafts?$/i],
	["sent", /^sent( items| messages| mail)?$/i],
	["archive", /^archives?$/i],
	["junk", /^(junk( e-?mail)?|spam)$/i],
	["trash", /^(trash|deleted( items| messages)?)$/i],
];

/** What a folder of path `path` is for, from its name alone. */
export function roleNamed(path: string): ServerFolder["role"] {
	const name = path.replace(/^inbox[./]/i, "");
	return NAMED.find(([, pattern]) => pattern.test(name))?.[0] ?? "";
}
