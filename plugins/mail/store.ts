// The Mail plugin's store (`rcarmo.mail.store`): each mailbox's settings, counts and check state, its messages as the
// lists show them, and its drafts. It checks no caller (the things layer admits them) and holds no secret, only the
// vault's tokens. Every write raises the mailbox's `revision` in its own commit, which is what tells readers to ask
// again. A write for a mailbox that is gone changes nothing, so a check that outlives its mailbox leaves no row.

import {
	and,
	arr,
	bool,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	invalid,
	json,
	lt,
	method,
	nul,
	obj,
	oneOf,
	opt,
	or,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	type Tx,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	AccountName,
	DraftContent,
	DraftRow,
	DraftState,
	MailAddress,
	MailboxId,
	MailRow,
	MailSettings,
	MailStatus,
	type Overview,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { mailPlugin } from "./plugin.ts";

const Counts = obj({ new: int(), todo: int(), waiting: int(), done: int(), junk: int() });
const NO_COUNTS: Static<typeof Counts> = { new: 0, todo: 0, waiting: 0, done: 0, junk: 0 };

/** A new mailbox's settings: no account, and nothing leaves. */
export const NO_SETTINGS: MailSettings = {
	from: { name: "", address: "" },
	inbound: null,
	outbound: null,
	sending: false,
};

/** A mailbox's own row. */
const BoxRow = obj({
	mailbox: MailboxId,
	settings: MailSettings,
	/** The vault's tokens of the passwords and keys (`""`: none). */
	inboundToken: str(),
	outboundToken: str(),
	counts: Counts,
	waitingDrafts: int(),
	revision: int(),
	checkedAt: EpochMs,
	checkError: str(),
	/** The sign-ins the account refused since one worked or it was set anew: at `REFUSALS_MAX` checks by themselves stop. */
	refusals: int(),
	/** How far the account's folder was read (`MailCursor`; `validity` `""`: not at all). */
	validity: str(),
	uid: int(),
	/** Who is signed in to the Microsoft 365 account (`""`: nobody), and whether they let Pi send as them. */
	account: str(),
	accountSends: bool(),
});
export type BoxRow = Static<typeof BoxRow>;

/** A message to add. */
const NewMail = obj({
	id: str(),
	source: oneOf("eml", "account"),
	ref: str(),
	from: MailAddress,
	subject: str(),
	snippet: str(),
	receivedAt: EpochMs,
	attachments: int(),
});
export type NewMail = Static<typeof NewMail>;

const Page = obj({ rows: arr(MailRow), more: bool() });
const Cursor = obj({ validity: str(), uid: int() });

/** Every mailbox's data and every write of it. */
/** The sign-ins refused in a row that stop a mailbox's checks by themselves: too few to lock an account. */
const REFUSALS_MAX = 3;

/** Whether a mailbox whose sign-in was refused `refusals` times in a row is checked only when asked. */
export function isPaused(refusals: number): boolean {
	return refusals >= REFUSALS_MAX;
}

export const MailStore = mailPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		boxes: queries(BoxRow, { one: obj({ mailbox: MailboxId }) }),
		all: method(obj({}), arr(BoxRow)),
		make: method(obj({ mailbox: MailboxId })),
		clear: method(obj({ mailbox: MailboxId })),
		box: method(obj({ mailbox: MailboxId }), union([BoxRow, nul()])),

		/** Sets the settings; answers the tokens they made void, already out of the row. */
		setSettings: method(obj({ mailbox: MailboxId, settings: MailSettings }), arr(str())),
		/** Sets an account's token (`""`: none); answers the one it replaced. */
		setToken: method(obj({ mailbox: MailboxId, account: AccountName, token: str() }), str()),
		/** Keeps a finished Microsoft 365 sign-in; `null`: the settings name another account by now, else as `setToken`. */
		keepSignIn: method(
			obj({
				mailbox: MailboxId,
				tenant: str(),
				client: str(),
				token: str(),
				account: str(),
				sends: bool(),
			}),
			union([str(), nul()]),
		),

		list: method(
			obj({
				mailbox: MailboxId,
				status: opt(MailStatus),
				query: opt(str()),
				after: opt(str()),
				limit: int(),
			}),
			Page,
		),
		mail: method(obj({ mailbox: MailboxId, id: str() }), union([MailRow, nul()])),
		/** The messages here that the account knows as `refs`, by their ref. */
		fetched: method(obj({ mailbox: MailboxId, refs: arr(str()) }), arr(obj({ ref: str(), mail: str() }))),
		/** Follows messages the account moved: each `from` is `to` now. */
		moved: method(obj({ mailbox: MailboxId, refs: arr(obj({ from: str(), to: str() })) })),
		/** Adds a message; answers whether it is new here (`gone`: the mailbox is). One known learns its ref. */
		add: method(obj({ mailbox: MailboxId, mail: NewMail }), oneOf("added", "known", "gone")),
		setStatus: method(obj({ mailbox: MailboxId, mails: arr(str()), status: MailStatus })),
		setNote: method(obj({ mailbox: MailboxId, id: str(), note: str() })),
		remove: method(obj({ mailbox: MailboxId, id: str() })),
		/** Moves the cursor of `account` (its `accountKey`) on; `false`: the mailbox reads another account now. */
		advance: method(obj({ mailbox: MailboxId, account: str(), cursor: Cursor }), bool()),
		/** Ends a check: why it failed (`""`: it worked), and whether the account refused the sign-in (`refused`). */
		checked: method(obj({ mailbox: MailboxId, error: str(), refused: bool() })),

		drafts: method(
			obj({ mailbox: MailboxId, after: opt(str()), limit: int() }),
			obj({ rows: arr(DraftRow), more: bool() }),
		),
		draft: method(obj({ mailbox: MailboxId, draft: str() }), union([DraftRow, nul()])),
		makeDraft: method(obj({ mailbox: MailboxId, by: oneOf("agent", "person"), content: DraftContent }), DraftRow),
		/** Replaces a draft's content; it is `by`'s from then on. */
		changeDraft: method(
			obj({
				mailbox: MailboxId,
				draft: str(),
				revision: int(),
				by: oneOf("agent", "person"),
				content: DraftContent,
			}),
			DraftRow,
		),
		removeDraft: method(obj({ mailbox: MailboxId, draft: str() })),
		reject: method(obj({ mailbox: MailboxId, draft: str(), revision: int(), why: str() })),
		/**
		 * Claims a draft for one send, `attempt`, and answers the account it goes through: of two at once, one gets it and
		 * the other is refused. Refused too when the mailbox can't send, or sends from another address than `from`.
		 */
		claim: method(
			obj({ mailbox: MailboxId, draft: str(), revision: int(), from: str(), attempt: str() }),
			obj({ draft: DraftRow, box: BoxRow }),
		),
		/** Ends attempt `attempt` as `state`. */
		settle: method(
			obj({ mailbox: MailboxId, draft: str(), attempt: str(), state: DraftState, detail: str() }),
			union([DraftRow, nul()]),
		),
		/** Marks the sends a stopped server left under way: nobody knows how they ended. */
		recover: method(obj({})),
	},
});

const Boxes = mailPlugin.table("boxes", {
	version: 1,
	columns: {
		mailbox: MailboxId,
		settings: json(MailSettings, { version: 1 }),
		inboundToken: str(),
		outboundToken: str(),
		counts: json(Counts, { version: 1 }),
		waitingDrafts: int(),
		revision: int(),
		checkedAt: EpochMs,
		checkError: str(),
		refusals: int(),
		validity: str(),
		uid: int(),
		account: str(),
		accountSends: bool(),
	},
	key: ["mailbox"],
});

const Mails = mailPlugin.table("mails", {
	version: 1,
	columns: {
		mailbox: MailboxId,
		id: str(),
		source: str(),
		ref: str(),
		from: json(MailAddress, { version: 1 }),
		subject: str(),
		snippet: str(),
		receivedAt: EpochMs,
		status: str(),
		note: str(),
		attachments: int(),
	},
	key: ["mailbox", "id"],
	indexes: {
		by_date: ["mailbox", "receivedAt", "id"],
		by_status: ["mailbox", "status", "receivedAt", "id"],
		by_ref: ["mailbox", "ref"],
	},
});

const Drafts = mailPlugin.table("drafts", {
	version: 1,
	columns: {
		mailbox: MailboxId,
		id: str(),
		revision: int(),
		state: str(),
		by: str(),
		content: json(DraftContent, { version: 1 }),
		updatedAt: EpochMs,
		detail: str(),
		attempt: str(),
	},
	key: ["mailbox", "id"],
	indexes: { by_change: ["mailbox", "updatedAt", "id"], by_state: ["state"] },
});

/** The states a draft can still be sent from. */
const SENDABLE: ReadonlySet<string> = new Set(["draft", "failed", "unknown"]);

/** The text a page of drafts stops after: a call's answer fits a link's frame (1 MiB), whatever the drafts say. */
const DRAFTS_PAGE_CHARS = 100_000;

/** What names the folder new mail is read from: a cursor holds for it alone. */
export function accountKey({ settings: { inbound }, account }: Pick<BoxRow, "settings" | "account">): string {
	if (inbound === null) return "";
	const whose =
		inbound.kind === "imap" ? [inbound.host, inbound.port, inbound.user] : [inbound.tenant, inbound.client, account];
	return JSON.stringify([inbound.kind, ...whose, inbound.folder]);
}

/** What a secret was given for: a change of it makes the secret void, so it never reaches another server. */
function secretKey({ inbound, outbound }: MailSettings, account: Static<typeof AccountName>): string {
	if (account === "inbound") {
		if (inbound === null) return "";
		return JSON.stringify(
			inbound.kind === "imap"
				? [inbound.host, inbound.port, inbound.security, inbound.user]
				: [inbound.tenant, inbound.client],
		);
	}
	if (outbound === null || outbound.kind === "m365") return "";
	return JSON.stringify(
		outbound.kind === "smtp"
			? [outbound.host, outbound.port, outbound.security, outbound.user]
			: [new URL(outbound.url).origin],
	);
}

/** What a mailbox's readers see of its row. */
export function overviewOf(box: BoxRow | undefined): Overview {
	return {
		revision: box?.revision ?? 0,
		counts: box?.counts ?? NO_COUNTS,
		waitingDrafts: box?.waitingDrafts ?? 0,
		from: box?.settings.from ?? NO_SETTINGS.from,
		inbound: (box?.settings.inbound ?? null) !== null,
		outbound: (box?.settings.outbound ?? null) !== null,
		sending: box?.settings.sending ?? false,
		checkedAt: box?.checkedAt ?? epochZero(),
		checkError: box?.checkError ?? "",
		paused: isPaused(box?.refusals ?? 0),
	};
}

/** A mailbox whose folder was not read yet. */
const UNREAD = { validity: "", uid: 0, checkedAt: epochZero(), checkError: "" };

function epochZero(): EpochMs {
	return 0 as EpochMs; // the brand's "none"
}

function gone() {
	return invalid("args", "mail: no such message or draft here", { message: messages.message("gone") });
}

/** Refuses a send from mailbox `box` that a person approved as from `from`, when it can't go out as they read it. */
function maySend({ settings, inboundToken, outboundToken, accountSends }: BoxRow, from: string): void {
	const { outbound } = settings;
	if (!settings.sending) {
		throw invalid("args", "mail: an Admin has not let this mailbox send", {
			message: messages.message("sendingOff"),
		});
	}
	if (outbound === null) {
		throw invalid("args", "mail: this mailbox has no outgoing account", {
			message: messages.message("noAccount"),
		});
	}
	if (settings.from.address === "") {
		throw invalid("args", "mail: this mailbox has no sender address", { message: messages.message("noSender") });
	}
	if (settings.from.address !== from) {
		throw invalid("args", `mail: this mailbox sends from ${settings.from.address} now, not ${from}`, {
			message: messages.message("senderChanged"),
		});
	}
	if (outbound.kind === "m365") {
		if (inboundToken !== "" && accountSends) return;
		throw invalid("args", "mail: the Microsoft 365 sign-in gives no permission to send: sign in again", {
			message: messages.message("m365NoSend"),
		});
	}
	if (outboundToken === "" && (outbound.kind === "api" || outbound.user !== "")) {
		throw invalid("args", "mail: the outgoing account's password or key is not set", {
			message: messages.message("noPassword"),
		});
	}
}

/** Serves `MailStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(MailStore, (_params, self) => {
		const boxes = self.table(Boxes);
		const mails = self.table(Mails);
		const drafts = self.table(Drafts);

		type StoredMail = NonNullable<Awaited<ReturnType<typeof mailIn>>>;
		type StoredDraft = NonNullable<Awaited<ReturnType<typeof draftIn>>>;
		const mailIn = (tx: Tx, mailbox: MailboxId, id: string) => tx.get(mails, { mailbox, id });
		const draftIn = (tx: Tx, mailbox: MailboxId, id: string) => tx.get(drafts, { mailbox, id });

		/** The message here that the account knows as `ref`. */
		const withRef = async (tx: Tx, mailbox: MailboxId, ref: string): Promise<StoredMail | undefined> => {
			if (ref === "") return undefined;
			// by_ref.
			const wanted = query(Mails).where((row) => and(eq(row.mailbox, mailbox), eq(row.ref, ref)));
			return (await tx.page(mails, wanted, 1)).items[0];
		};

		// The columns are plain text; only this file writes them, from the contract's own values.
		const mailRow = ({ mailbox: _mailbox, ...row }: StoredMail): MailRow => row as MailRow;
		const draftRow = ({ id, revision, state, by, content, updatedAt, detail }: StoredDraft): DraftRow => ({
			id,
			revision,
			state: state as DraftRow["state"],
			by: by as DraftRow["by"],
			to: content.to,
			cc: content.cc ?? [],
			bcc: content.bcc ?? [],
			subject: content.subject,
			text: content.text,
			inReplyTo: content.inReplyTo ?? null,
			updatedAt,
			detail,
		});

		/** Changes mailbox `mailbox`'s row by `change` and raises its revision; nothing when it is gone. */
		const touch = async (tx: Tx, mailbox: MailboxId, change: (box: BoxRow) => Partial<BoxRow> = () => ({})) => {
			const box = await tx.get(boxes, { mailbox });
			if (box === undefined) return false;
			tx.update(boxes, { mailbox }, { ...change(box), revision: box.revision + 1 });
			return true;
		};
		const recount =
			(from: string | undefined, to: string | undefined, by = 1) =>
			(box: BoxRow) => {
				const counts: Record<string, number> = { ...box.counts };
				if (from !== undefined) counts[from] = Math.max(0, (counts[from] ?? 0) - by);
				if (to !== undefined) counts[to] = (counts[to] ?? 0) + by;
				return { counts: counts as BoxRow["counts"] };
			};
		const waiting = (from: string | undefined, to: string | undefined) => (box: BoxRow) => ({
			waitingDrafts: Math.max(0, box.waitingDrafts - (from === "draft" ? 1 : 0) + (to === "draft" ? 1 : 0)),
		});

		/** The draft as an approval or an edit names it: still open, at `revision`. */
		const openDraft = async (tx: Tx, mailbox: MailboxId, id: string, revision: number) => {
			const row = await draftIn(tx, mailbox, id);
			if (row === undefined) throw gone();
			if (!SENDABLE.has(row.state)) {
				throw invalid("args", `mail: draft ${id} is ${row.state}: it can no longer be changed or sent`, {
					message: messages.message("draftNotOpen"),
				});
			}
			if (row.revision !== revision) {
				throw invalid("args", `mail: draft ${id} is at revision ${row.revision}, not ${revision}: read it again`, {
					message: messages.message("draftChanged"),
				});
			}
			return row;
		};

		return {
			boxes: self.queries(
				boxes,
				{ map: (row) => row, reads: BOX_COLUMNS },
				{
					// The key.
					one: ({ mailbox }: { mailbox: MailboxId }) => query(Boxes).where((row) => eq(row.mailbox, mailbox)),
				},
			),
			all: (_args, ctx) =>
				self.tx(async (tx) => {
					const all: BoxRow[] = [];
					for await (const row of tx.rows(boxes, query(Boxes))) all.push(row);
					return all;
				}, ctx),
			make: ({ mailbox }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(boxes, { mailbox })) !== undefined) return null;
					tx.put(boxes, {
						mailbox,
						settings: NO_SETTINGS,
						inboundToken: "",
						outboundToken: "",
						counts: NO_COUNTS,
						waitingDrafts: 0,
						revision: 1,
						checkedAt: epochZero(),
						checkError: "",
						refusals: 0,
						validity: "",
						uid: 0,
						account: "",
						accountSends: false,
					});
					return null;
				}, ctx),
			clear: ({ mailbox }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(boxes, { mailbox });
					tx.deleteWhere(mails, (row) => eq(row.mailbox, mailbox));
					tx.deleteWhere(drafts, (row) => eq(row.mailbox, mailbox));
					return null;
				}, ctx),
			box: ({ mailbox }, ctx) => self.tx(async (tx) => (await tx.get(boxes, { mailbox })) ?? null, ctx),

			setSettings: ({ mailbox, settings }, ctx) =>
				self.tx(async (tx) => {
					const voided: string[] = [];
					await touch(tx, mailbox, (box) => {
						const change: Partial<BoxRow> = { settings, refusals: 0 };
						const keep = (account: Static<typeof AccountName>, token: string) => {
							if (token === "" || secretKey(box.settings, account) === secretKey(settings, account))
								return token;
							voided.push(token);
							return "";
						};
						const inboundToken = keep("inbound", box.inboundToken);
						const signedIn = inboundToken !== "" && settings.inbound?.kind === "m365";
						const { account, accountSends } = signedIn ? box : { account: "", accountSends: false };
						return {
							...change,
							inboundToken,
							outboundToken: keep("outbound", box.outboundToken),
							account,
							accountSends,
							...(accountKey(box) !== accountKey({ settings, account }) ? UNREAD : {}),
						};
					});
					return voided;
				}, ctx),
			setToken: ({ mailbox, account, token }, ctx) =>
				self.tx(async (tx) => {
					let replaced = "";
					const there = await touch(tx, mailbox, (box) => {
						replaced = account === "inbound" ? box.inboundToken : box.outboundToken;
						if (account === "outbound") return { outboundToken: token };
						return { inboundToken: token, account: "", accountSends: false, refusals: 0 };
					});
					return there ? replaced : token;
				}, ctx),
			keepSignIn: ({ mailbox, tenant, client, token, account, sends }, ctx) =>
				self.tx(async (tx) => {
					const box = await tx.get(boxes, { mailbox });
					const inbound = box?.settings.inbound;
					if (box === undefined || inbound?.kind !== "m365") return null;
					if (inbound.tenant !== tenant || inbound.client !== client) return null;
					const { from } = box.settings;
					await touch(tx, mailbox, () => ({
						inboundToken: token,
						account,
						accountSends: sends,
						refusals: 0,
						// The one address this account surely sends from, where a person named none.
						settings: { ...box.settings, from: from.address === "" ? { ...from, address: account } : from },
						...(accountKey(box) === accountKey({ settings: box.settings, account }) ? {} : UNREAD),
					}));
					return box.inboundToken;
				}, ctx),

			list: ({ mailbox, status, query: asked, after, limit }, ctx) =>
				self.tx(async (tx) => {
					const start = after === undefined ? undefined : await mailIn(tx, mailbox, after);
					// Removed since: starting over would page round and round.
					if (after !== undefined && start === undefined) throw gone();
					// by_status or by_date, the mailbox (and status) fixed, the newest first.
					const wanted = query(Mails)
						.where((row) =>
							and(
								eq(row.mailbox, mailbox),
								...(status === undefined ? [] : [eq(row.status, status)]),
								...(start === undefined
									? []
									: [
											or(
												lt(row.receivedAt, start.receivedAt),
												and(eq(row.receivedAt, start.receivedAt), lt(row.id, start.id)),
											),
										]),
							),
						)
						.orderBy((row) => row.receivedAt, "desc")
						.orderBy((row) => row.id, "desc");
					const words = (asked ?? "").toLowerCase().split(/\s+/).filter(Boolean);
					const rows: MailRow[] = [];
					for await (const row of tx.rows(mails, wanted)) {
						const text =
							words.length === 0
								? ""
								: `${row.from.name} ${row.from.address} ${row.subject} ${row.snippet} ${row.note}`.toLowerCase();
						if (!words.every((word) => text.includes(word))) continue;
						if (rows.length === limit) return { rows, more: true };
						rows.push(mailRow(row));
					}
					return { rows, more: false };
				}, ctx),
			mail: ({ mailbox, id }, ctx) =>
				self.tx(async (tx) => {
					const row = await mailIn(tx, mailbox, id);
					return row === undefined ? null : mailRow(row);
				}, ctx),
			fetched: ({ mailbox, refs }, ctx) =>
				self.tx(async (tx) => {
					const found: { ref: string; mail: string }[] = [];
					for (const ref of new Set(refs)) {
						const row = await withRef(tx, mailbox, ref);
						if (row !== undefined) found.push({ ref, mail: row.id });
					}
					return found;
				}, ctx),
			moved: ({ mailbox, refs }, ctx) =>
				self.tx(async (tx) => {
					let any = false;
					for (const { from, to } of refs) {
						const row = from === to ? undefined : await withRef(tx, mailbox, from);
						if (row === undefined) continue;
						tx.update(mails, { mailbox, id: row.id }, { ref: to });
						any = true;
					}
					if (any) await touch(tx, mailbox);
					return null;
				}, ctx),
			add: ({ mailbox, mail }, ctx) =>
				self.tx(async (tx) => {
					const known = await mailIn(tx, mailbox, mail.id);
					if (known !== undefined) {
						if (mail.ref !== "" && mail.ref !== known.ref) {
							tx.update(mails, { mailbox, id: mail.id }, { ref: mail.ref });
							await touch(tx, mailbox);
						}
						return "known";
					}
					if (!(await touch(tx, mailbox, recount(undefined, "new")))) return "gone";
					tx.put(mails, { mailbox, ...mail, status: "new", note: "" });
					return "added";
				}, ctx),
			setStatus: ({ mailbox, mails: ids, status }, ctx) =>
				self.tx(async (tx) => {
					const found: StoredMail[] = [];
					for (const id of new Set(ids)) {
						const row = await mailIn(tx, mailbox, id);
						if (row === undefined) throw gone();
						if (row.status !== status) found.push(row);
					}
					if (found.length === 0) return null;
					for (const { id } of found) tx.update(mails, { mailbox, id }, { status });
					await touch(tx, mailbox, (box) => {
						let counts = box.counts;
						for (const row of found) counts = recount(row.status, status)({ ...box, counts }).counts;
						return { counts };
					});
					return null;
				}, ctx),
			setNote: ({ mailbox, id, note }, ctx) =>
				self.tx(async (tx) => {
					if ((await mailIn(tx, mailbox, id)) === undefined) throw gone();
					tx.update(mails, { mailbox, id }, { note });
					await touch(tx, mailbox);
					return null;
				}, ctx),
			remove: ({ mailbox, id }, ctx) =>
				self.tx(async (tx) => {
					const row = await mailIn(tx, mailbox, id);
					if (row === undefined) return null;
					tx.delete(mails, { mailbox, id });
					await touch(tx, mailbox, recount(row.status, undefined));
					return null;
				}, ctx),
			advance: ({ mailbox, account, cursor }, ctx) =>
				self.tx(async (tx) => {
					const box = await tx.get(boxes, { mailbox });
					if (box === undefined || accountKey(box) !== account) return false;
					// Not a change readers see: no revision.
					tx.update(boxes, { mailbox }, { validity: cursor.validity, uid: cursor.uid });
					return true;
				}, ctx),
			checked: ({ mailbox, error, refused }, ctx) =>
				self.tx(async (tx) => {
					await touch(tx, mailbox, (box) => ({
						checkedAt: epochNow(),
						checkError: error,
						// Any other failure says nothing about the sign-in.
						refusals: error === "" ? 0 : box.refusals + (refused ? 1 : 0),
					}));
					return null;
				}, ctx),

			drafts: ({ mailbox, after, limit }, ctx) =>
				self.tx(async (tx) => {
					const start = after === undefined ? undefined : await draftIn(tx, mailbox, after);
					if (after !== undefined && start === undefined) throw gone();
					// by_change, the mailbox fixed, the newest first.
					const wanted = query(Drafts)
						.where((row) =>
							and(
								eq(row.mailbox, mailbox),
								...(start === undefined
									? []
									: [
											or(
												lt(row.updatedAt, start.updatedAt),
												and(eq(row.updatedAt, start.updatedAt), lt(row.id, start.id)),
											),
										]),
							),
						)
						.orderBy((row) => row.updatedAt, "desc")
						.orderBy((row) => row.id, "desc");
					const rows: DraftRow[] = [];
					let size = 0;
					for await (const row of tx.rows(drafts, wanted)) {
						if (rows.length === limit || size > DRAFTS_PAGE_CHARS) return { rows, more: true };
						rows.push(draftRow(row));
						size += JSON.stringify(row.content).length;
					}
					return { rows, more: false };
				}, ctx),
			draft: ({ mailbox, draft }, ctx) =>
				self.tx(async (tx) => {
					const row = await draftIn(tx, mailbox, draft);
					return row === undefined ? null : draftRow(row);
				}, ctx),
			makeDraft: ({ mailbox, by, content }, ctx) =>
				self.tx(async (tx) => {
					if (!(await touch(tx, mailbox, waiting(undefined, "draft")))) throw gone();
					const row = {
						mailbox,
						id: uuidv7(),
						revision: 1,
						state: "draft",
						by,
						content,
						updatedAt: epochNow(),
						detail: "",
						attempt: "",
					};
					tx.put(drafts, row);
					return draftRow(row);
				}, ctx),
			changeDraft: ({ mailbox, draft, revision, by, content }, ctx) =>
				self.tx(async (tx) => {
					const row = await openDraft(tx, mailbox, draft, revision);
					const change = {
						content,
						by,
						revision: revision + 1,
						state: "draft",
						detail: "",
						updatedAt: epochNow(),
					};
					tx.update(drafts, { mailbox, id: draft }, change);
					await touch(tx, mailbox, waiting(row.state, "draft"));
					return draftRow({ ...row, ...change });
				}, ctx),
			removeDraft: ({ mailbox, draft }, ctx) =>
				self.tx(async (tx) => {
					const row = await draftIn(tx, mailbox, draft);
					if (row === undefined) return null;
					if (row.state === "sending") {
						throw invalid("args", `mail: draft ${draft} is being sent`, {
							message: messages.message("draftNotOpen"),
						});
					}
					tx.delete(drafts, { mailbox, id: draft });
					await touch(tx, mailbox, waiting(row.state, undefined));
					return null;
				}, ctx),
			reject: ({ mailbox, draft, revision, why }, ctx) =>
				self.tx(async (tx) => {
					const row = await openDraft(tx, mailbox, draft, revision);
					tx.update(drafts, { mailbox, id: draft }, { state: "rejected", detail: why, updatedAt: epochNow() });
					await touch(tx, mailbox, waiting(row.state, undefined));
					return null;
				}, ctx),
			claim: ({ mailbox, draft, revision, from, attempt }, ctx) =>
				self.tx(async (tx) => {
					const row = await openDraft(tx, mailbox, draft, revision);
					const box = await tx.get(boxes, { mailbox });
					if (box === undefined) throw gone();
					maySend(box, from);
					const change = { state: "sending", attempt, detail: "", updatedAt: epochNow() };
					tx.update(drafts, { mailbox, id: draft }, change);
					await touch(tx, mailbox, waiting(row.state, undefined));
					return { draft: draftRow({ ...row, ...change }), box };
				}, ctx),
			settle: ({ mailbox, draft, attempt, state, detail }, ctx) =>
				self.tx(async (tx) => {
					const row = await draftIn(tx, mailbox, draft);
					// Its own attempt only: also after `recover` called it unknown while it was still running (a reload).
					if (row === undefined || row.attempt !== attempt) return null;
					const change = { state, detail, updatedAt: epochNow() };
					tx.update(drafts, { mailbox, id: draft }, change);
					await touch(tx, mailbox);
					return draftRow({ ...row, ...change });
				}, ctx),
			recover: (_args, ctx) =>
				self.tx(async (tx) => {
					// by_state.
					const cut = await tx.page(
						drafts,
						query(Drafts).where((row) => eq(row.state, "sending")),
						1_000,
					);
					for (const { mailbox, id } of cut.items) {
						tx.update(drafts, { mailbox, id }, { state: "unknown", detail: "", updatedAt: epochNow() });
						await touch(tx, mailbox);
					}
					return null;
				}, ctx),
		};
	});
}

/** The columns `boxes` reads: all of them. */
const BOX_COLUMNS = [
	"mailbox",
	"settings",
	"inboundToken",
	"outboundToken",
	"counts",
	"waitingDrafts",
	"revision",
	"checkedAt",
	"checkError",
	"refusals",
	"validity",
	"uid",
	"account",
	"accountSends",
] as const;
