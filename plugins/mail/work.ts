// A mailbox's work with its servers: new mail, what is asked of the mail account, and approved mail. One object a mailbox
// (`rcarmo.mail.work`), so a check asked for while one runs joins it. A check and a send run on the server's own time:
// a caller who goes away stops neither. It checks no caller: the kind's ticks do.

import {
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Ctx,
	contribute,
	type EpochMs,
	epochNow,
	type FacetHost,
	int,
	invalid,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	sleep,
	str,
	untilAborted,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { type FetchedMail, type MailAccount, NotThere, SignInRefused } from "./account.ts";
import {
	AccountName,
	DraftRow,
	FolderName,
	type MailAddress,
	MailboxId,
	MailId,
	ServerFolder,
	ServerPage,
	ServerRef,
	ServerSearch,
} from "./contract.ts";
import { type ParsedMail, parseMail } from "./eml.ts";
import { keepRaw, mailIdOf, readRaw, removeRaw } from "./files.ts";
import { imapAccount } from "./imap.ts";
import { m365Account, type TokenOf } from "./m365.ts";
import { type M365Credential, refreshed } from "./m365-sign-in.ts";
import { messages } from "./messages.ts";
import { deliver, type Outgoing, rawOf, reasonOf, type SendResult, testSmtp, viaM365 } from "./outbound.ts";
import { mailPlugin } from "./plugin.ts";
import { accountKey, type BoxRow, isPaused, MailStore } from "./store.ts";

/** How often the mailboxes due for a check are looked for. */
const TICK_MS = 15_000;

/** The characters of a message its row shows. */
const SNIPPET_MAX = 200;

const Checked = obj({ added: int(), skipped: int() });

/** A mailbox's checks and sends. */
export const MailWork = mailPlugin.local("work", {
	version: 1,
	params: { mailbox: MailboxId },
	members: {
		/** Fetches new mail; its failure is kept in the mailbox (`checkError`) and thrown. */
		check: method(obj({}), Checked),
		/** What is asked of the mail account itself (`contract.ts`). */
		folders: method(obj({}), arr(ServerFolder)),
		search: method(ServerSearch, ServerPage),
		fetch: method(obj({ ref: ServerRef }), obj({ mail: MailId, known: bool() })),
		flag: method(obj({ refs: arr(ServerRef), read: opt(bool()), flagged: opt(bool()) })),
		move: method(obj({ refs: arr(ServerRef), folder: FolderName }), arr(str())),
		/** Puts draft `draft` at `revision` in the account's Drafts folder. */
		saveDraft: method(obj({ draft: str(), revision: int() })),
		/** Signs in with account `account`'s settings. */
		test: method(obj({ account: AccountName })),
		/** Sends draft `draft` at `revision` from `from`, once; answers it as it ended. */
		send: method(obj({ draft: str(), revision: int(), from: str() }), DraftRow),
		/** Removes the vault's items `tokens` that the mailbox no longer names. */
		forget: method(obj({ tokens: arr(str()) })),
		/** Removes every message kept on disk: the mailbox is gone. Safe to repeat. */
		clear: method(obj({})),
	},
});

/** Thrown inside a check whose mailbox is gone or reads another account now: it ends, and is no failure. */
class Superseded extends Error {}

/** Keeps a message in mailbox `mailbox`: its bytes, then its row. `ref` `""`: it came as a file, from no account. */
export async function keepMail(
	store: Reference<typeof MailStore>,
	dataDir: string,
	mailbox: MailboxId,
	{ raw, receivedAt: arrivedAt, ref }: FetchedMail,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly mail: string; readonly state: "added" | "known" | "gone" }> {
	const parsed = await parseMail(raw);
	const id = mailIdOf(raw);
	await keepRaw(dataDir, mailbox, id, raw);
	const now = epochNow();
	const state = await store.add(
		{
			mailbox,
			mail: {
				id,
				source: ref === "" ? "eml" : "account",
				ref,
				from: parsed.from,
				subject: parsed.subject,
				snippet: parsed.text
					.slice(0, SNIPPET_MAX * 4)
					.replace(/\s+/g, " ")
					.trim()
					.slice(0, SNIPPET_MAX),
				// Never in the future: a forged date would keep a message on top.
				receivedAt: Math.min(arrivedAt ?? parsed.sentAt ?? now, now) as typeof now,
				attachments: parsed.files.length,
			},
		},
		ctx,
	);
	if (state === "gone") await removeRaw(dataDir, mailbox);
	return { mail: id, state };
}

/** The refusal of a server that could not be reached or refused the sign-in. */
function unreachable(error: unknown) {
	const why = reasonOf(error);
	return invalid("args", `mail: connection failed: ${why}`, {
		message: messages.message("connectionFailed", why),
	});
}

/** The thread a reply continues. */
function answersOf({ messageId, references }: ParsedMail): Outgoing["answers"] {
	const ids = (text: string) => text.match(/<[^<>\s]{1,500}>/g) ?? [];
	const answered = ids(messageId)[0];
	return answered === undefined
		? undefined
		: { messageId: answered, references: ids(references).slice(-20).join(" ") };
}

/** Serves `MailWork` on `host`. */
export function serveWork(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(MailWork, ({ mailbox }, self) => {
		const store = self.get(MailStore, {});
		const secrets = self.get(Secrets, {});
		const runtime = self.registry(ServerRuntime);
		// A reload of the plugin ends a check under way: the new code's goes on from its cursor.
		const life = new AbortController();
		self.onLive(async (ctx) => {
			await untilAborted(ctx);
			life.abort();
		});
		let checking: Promise<{ added: number; skipped: number }> | undefined;

		/** Runs `use` with the secret `token` names (`""`: none kept, an empty one). */
		const withKept = <T>(token: string, use: (secret: string) => Promise<T>, ctx: Ctx<PiRoamPrincipal>) =>
			token === ""
				? use("")
				: withSecret(secrets, { thing: mailbox, token }, (bytes) => use(new TextDecoder().decode(bytes)), ctx);

		/** The access token of the sign-in the vault keeps as `kept`, until a minute before it ends. */
		let access: { readonly kept: string; readonly token: string; readonly until: number } | undefined;
		const tokenOf =
			(kept: string, ctx: Ctx<PiRoamPrincipal>, signal?: AbortSignal): TokenOf =>
			async (fresh) => {
				if (!fresh && access?.kept === kept && Date.now() < access.until) return access.token;
				return withKept(
					kept,
					async (secret) => {
						const credential = JSON.parse(secret) as M365Credential;
						const next = await refreshed(credential, signal);
						if (next.refresh !== credential.refresh) {
							const value = new TextEncoder().encode(JSON.stringify({ ...credential, refresh: next.refresh }));
							// The one it replaces goes on working a while, so a sign-in changed meanwhile loses nothing.
							await secrets
								.replace({ thing: mailbox, token: kept, value }, ctx)
								.catch((error: unknown) => reportError("mail: a new Microsoft token was not kept", error, ctx));
						}
						access = { kept, token: next.access, until: Date.now() + next.lastsMs - 60_000 };
						return next.access;
					},
					ctx,
				);
			};

		/** Runs `use` with the mailbox's account; refused where it has none, or no password or sign-in. */
		const withAccount = async <T>(
			box: BoxRow | null,
			use: (account: MailAccount) => Promise<T>,
			signal: AbortSignal | undefined,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<T> => {
			const settings = box?.settings.inbound ?? null;
			if (box === null || settings === null) {
				throw invalid("args", "mail: this mailbox reads no mail account: a person sets one in its Settings", {
					message: messages.message("noAccount"),
				});
			}
			const token = box.inboundToken;
			if (settings.kind === "m365") {
				if (token === "") {
					throw invalid("args", "mail: nobody is signed in to the Microsoft 365 account", {
						message: messages.message("m365SignedOut"),
					});
				}
				return use(m365Account(settings, tokenOf(token, ctx, signal), signal));
			}
			if (token === "") {
				throw invalid("args", "mail: the IMAP password is not set", { message: messages.message("noPassword") });
			}
			return withKept(token, (password) => use(imapAccount(settings, password, signal)), ctx);
		};

		/** Asks the account for a caller, whose going away ends it; its failures as the caller's refusals. */
		const asking = async <T>(use: (account: MailAccount) => Promise<T>, ctx: Ctx<PiRoamPrincipal>): Promise<T> => {
			const box = await store.box({ mailbox }, ctx);
			try {
				return await withAccount(box, use, ctx.abortSignal, ctx);
			} catch (error) {
				if ((error as { readonly code?: string }).code === "invalid") throw error;
				if (error instanceof NotThere) {
					throw invalid("args", "mail: that message is no longer there in the account: search again", {
						message: messages.message("goneThere"),
					});
				}
				throw unreachable(error);
			}
		};

		/** Draft `id` as it goes out, from `from`, answering what it answers. */
		const outgoing = async (
			{ id, revision, to, cc, bcc, subject, text }: DraftRow,
			from: MailAddress,
			answered: Uint8Array | undefined,
		): Promise<Outgoing> => {
			const answers = answered === undefined ? undefined : answersOf(await parseMail(answered));
			return { key: `${id}.${revision}`, from, to, cc, bcc, subject, text, answers };
		};

		const check = async (ctx: Ctx<PiRoamPrincipal>) => {
			const { dataDir } = runtime.value;
			const mails = await ctx.get(MailStore, {});
			const box = await mails.box({ mailbox }, ctx);
			const account = box === null ? "" : accountKey(box);
			const cursor = box === null || box.validity === "" ? undefined : { validity: box.validity, uid: box.uid };
			let added = 0;
			let skipped = 0;
			try {
				const passed = await withAccount(
					box,
					(from) =>
						from.fetchNew(cursor, {
							keep: async (mail) => {
								const kept = await keepMail(mails, dataDir, mailbox, mail, ctx).catch((error) => {
									if ((error as { readonly code?: string }).code !== "invalid") throw error;
									return undefined;
								});
								if (kept === undefined) skipped += 1;
								else if (kept.state === "gone") throw new Superseded();
								else if (kept.state === "added") added += 1;
							},
							advanced: async (next) => {
								if (!(await mails.advance({ mailbox, account, cursor: next }, ctx))) throw new Superseded();
							},
						}),
					life.signal,
					ctx,
				);
				skipped += passed.skipped;
				// Kept as text: whoever opens the mailbox next learns of it too.
				const error = skipped === 0 ? "" : `${skipped} skipped: over 25 MiB, not readable or not downloaded`;
				await mails.checked({ mailbox, error, signIn: "worked" }, ctx);
				return { added, skipped };
			} catch (error) {
				if (error instanceof Superseded || life.signal.aborted) return { added, skipped };
				// Nothing is set up yet: no failure of a check to remember.
				if ((error as { readonly code?: string }).code === "invalid") throw error;
				await mails.checked(
					{ mailbox, error: reasonOf(error), signIn: error instanceof SignInRefused ? "refused" : "unknown" },
					ctx,
				);
				throw unreachable(error);
			}
		};

		return {
			check: async () => {
				checking ??= runtime.value.host.root(check, BACKGROUND_CONTEXT).finally(() => {
					checking = undefined;
				});
				return checking;
			},
			folders: (_args, ctx) => asking((account) => account.folders(), ctx),
			search: async (asked, ctx) => {
				const { rows, next } = await asking((account) => account.search(asked), ctx);
				const here = await store.fetched({ mailbox, refs: rows.map(({ ref }) => ref) }, ctx);
				const mails = new Map(here.map(({ ref, mail }) => [ref, mail]));
				return {
					rows: rows.map((row) => ({
						...row,
						receivedAt: row.receivedAt as EpochMs, // a moment the server gave
						mail: mails.get(row.ref) ?? null,
					})),
					next,
				};
			},
			fetch: async ({ ref }, ctx) => {
				const [here] = await store.fetched({ mailbox, refs: [ref] }, ctx);
				if (here !== undefined) return { mail: here.mail, known: true };
				const mail = await asking(async (account) => {
					const found = await account.fetch(ref);
					if (found === undefined) throw new NotThere();
					return found;
				}, ctx);
				const kept = await keepMail(store, runtime.value.dataDir, mailbox, mail, ctx);
				if (kept.state === "gone") throw invalid("args", "mail: the mailbox is gone");
				return { mail: kept.mail, known: kept.state === "known" };
			},
			flag: async ({ refs, ...change }, ctx) => {
				await asking((account) => account.flag(refs, change), ctx);
				return null;
			},
			move: async ({ refs, folder }, ctx) => {
				const moved = new Map<string, string>();
				try {
					await asking((account) => account.move(refs, folder, (from, to) => moved.set(from, to)), ctx);
				} finally {
					// Also when it failed half way or its caller left: what was moved is followed.
					const pairs = [...moved].map(([from, to]) => ({ from, to }));
					await runtime.value.host.root(
						async (own) => (await own.get(MailStore, {})).moved({ mailbox, refs: pairs }, own),
						BACKGROUND_CONTEXT,
					);
				}
				return refs.map((ref) => moved.get(ref) ?? "");
			},
			saveDraft: async ({ draft: id, revision }, ctx) => {
				const draft = await store.draft({ mailbox, draft: id }, ctx);
				const from = (await store.box({ mailbox }, ctx))?.settings.from;
				if (draft === null || from === undefined) {
					throw invalid("args", `mail: no draft ${id} here`, { message: messages.message("draftGone") });
				}
				if (draft.revision !== revision) {
					throw invalid(
						"args",
						`mail: draft ${id} is at revision ${draft.revision}, not ${revision}: read it again`,
						{
							message: messages.message("draftChanged"),
						},
					);
				}
				if (from.address === "") {
					throw invalid("args", "mail: this mailbox has no sender address", {
						message: messages.message("noSender"),
					});
				}
				const answered = draft.inReplyTo
					? await readRaw(runtime.value.dataDir, mailbox, draft.inReplyTo)
					: undefined;
				const raw = await rawOf(await outgoing(draft, from, answered));
				await asking((account) => account.putDraft(raw), ctx);
				return null;
			},
			test: async ({ account }, ctx) => {
				if (account === "inbound") {
					await asking((inbound) => inbound.test(), ctx);
					return null;
				}
				const box = await store.box({ mailbox }, ctx);
				const outbound = box?.settings.outbound ?? null;
				if (box === null || outbound === null || outbound.kind !== "smtp") {
					throw invalid("args", "mail: this mailbox has no SMTP server to test", {
						message: messages.message("noAccount"),
					});
				}
				if (outbound.user !== "" && box.outboundToken === "") {
					throw invalid("args", "mail: the SMTP password is not set", { message: messages.message("noPassword") });
				}
				await withKept(box.outboundToken, (password) => testSmtp(outbound, password), ctx).catch((error) => {
					throw unreachable(error);
				});
				return null;
			},
			send: ({ draft: id, revision, from }) =>
				runtime.value.host.root(async (ctx) => {
					const { dataDir } = runtime.value;
					const drafts = await ctx.get(MailStore, {});
					const asked = await drafts.draft({ mailbox, draft: id }, ctx);
					// Read before the claim: nothing slow stands between it and the send.
					const answered = asked?.inReplyTo ? await readRaw(dataDir, mailbox, asked.inReplyTo) : undefined;
					const attempt = uuidv7();
					const { draft, box } = await drafts.claim({ mailbox, draft: id, revision, from, attempt }, ctx);
					let result: SendResult;
					try {
						const mail = await outgoing(draft, box.settings.from, answered);
						const outbound = box.settings.outbound!;
						result =
							outbound.kind === "m365"
								? await viaM365(tokenOf(box.inboundToken, ctx), mail)
								: await withKept(box.outboundToken, (secret) => deliver(outbound, secret, mail), ctx);
					} catch (error) {
						// `deliver` never throws: the vault gave no password, so nothing was sent.
						result = { state: "failed", detail: reasonOf(error) };
					}
					const settled = await drafts.settle({ mailbox, draft: id, attempt, ...result }, ctx);
					return settled ?? { ...draft, ...result };
				}, BACKGROUND_CONTEXT),
			forget: async ({ tokens }, ctx) => {
				for (const token of tokens) {
					// One left behind is sealed and named by nothing; the vault drops it with the mailbox.
					await secrets
						.remove({ thing: mailbox, token }, ctx)
						.catch((error: unknown) => reportError("mail: a replaced secret was not removed", error, ctx));
				}
				return null;
			},
			clear: async () => {
				await removeRaw(runtime.value.dataDir, mailbox);
				return null;
			},
		};
	});

	contribute(host, mailPlugin.id("checks"), (self) => {
		const store = self.get(MailStore, {});
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			await store.recover({}, ctx);
			while (!ctx.abortSignal?.aborted) {
				const due = (await store.all({}, ctx)).filter(({ settings, inboundToken, checkedAt, refusals }) => {
					const minutes = settings.inbound?.minutes ?? 0;
					return (
						minutes > 0 &&
						!isPaused(refusals) &&
						inboundToken !== "" &&
						epochNow() - checkedAt >= minutes * 60_000
					);
				});
				// Not waited for: a slow server holds up no other mailbox, and a check still running is joined.
				for (const { mailbox } of due) {
					runtime.value.host
						.root(async (root) => (await root.get(MailWork, { mailbox })).check({}, root), BACKGROUND_CONTEXT)
						// Kept in the mailbox (`checkError`), where people see it.
						.catch(() => {});
				}
				await sleep(TICK_MS, ctx);
			}
		});
	});
}
