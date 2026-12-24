// The Mail plugin on the server: the mailbox kind over its store, its files and its work with the mail servers.
//
// Mail leaves by one member, `send`, which the Approve tick alone gives and people alone can hold (`contract.ts`). It
// names the revision and the sender the person read, and the store claims the draft for one send in one commit.

import { defineFacet, forbidden, invalid, type PersonId } from "@earendil-works/pi-roam/v1";
import { fileTypes } from "@earendil-works/pi-roam/v1/files";
import { ServerRuntime, serveRequestTypes, thingServer } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows, CredentialSignIns, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	type DraftContent,
	EML_TYPE,
	M365_FLOW,
	type MailboxId,
	MailboxKind,
	type MailSettings,
	MESSAGE_BYTES_MAX,
	PART_BYTES,
	SendApproval,
	TEXT_MAX,
} from "./contract.ts";
import { oneLine, type ParsedMail, parseMail } from "./eml.ts";
import { readRaw, removeRaw } from "./files.ts";
import { type M365Credential, m365Flow, sendsWith } from "./m365-sign-in.ts";
import { messages } from "./messages.ts";
import { servePages } from "./pages.ts";
import { MailStore, NO_SETTINGS, overviewOf, serveStore } from "./store.ts";
import { keepMail, MailWork, serveWork } from "./work.ts";

/** The uploads one caller may have under way: the oldest gives way. */
const UPLOADS_MAX = 4;

/** How long a message read stays parsed: a download asks for it piece by piece. */
const PARSED_MS = 60_000;

/** The attachments a read lists. */
const FILES_MAX = 200;

function gone() {
	return invalid("args", "mail: no such message here", { message: messages.message("gone") });
}

const ADDRESS = /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+$/;

/** `address` trimmed; refused when it is no plain address: a header is never written from anything else. */
function addressOf(address: string): string {
	const plain = address.trim();
	if (plain.length > 320 || !ADDRESS.test(plain)) {
		throw invalid("args", `mail: ${JSON.stringify(plain.slice(0, 100))} is not an email address`, {
			message: messages.message("badAddress", oneLine(plain, 100)),
		});
	}
	return plain;
}

/** `content` as it is kept: plain addresses, each once, and a subject of one line. */
function cleaned({ to, cc, bcc, subject, text, inReplyTo }: DraftContent): DraftContent {
	const seen = new Set<string>();
	const once = (list: readonly string[] = []) =>
		list.map(addressOf).filter((address) => {
			const key = address.toLowerCase();
			return !seen.has(key) && seen.add(key) !== undefined;
		});
	const content = { to: once(to), cc: once(cc), bcc: once(bcc), subject: oneLine(subject, 998), text };
	return inReplyTo === undefined ? content : { ...content, inReplyTo };
}

/** Refuses a server name that is no host name or IP address. */
function checkHost(host: string): void {
	if (!/^(\[?[0-9a-f:]+\]?|[a-z0-9]([a-z0-9._-]*[a-z0-9])?)$/i.test(host)) {
		throw invalid("args", "mail: not a server name", { message: messages.message("badHost") });
	}
}

/** The names of this machine itself, where plain http is no risk. */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** `settings` checked. */
function checkedSettings({ from, inbound, outbound, sending }: MailSettings): MailSettings {
	const address = from.address.trim() === "" ? "" : addressOf(from.address);
	if (inbound?.kind === "imap") {
		checkHost(inbound.host);
		if (inbound.user === "") {
			throw invalid("args", "mail: the IMAP user name is empty", { message: messages.message("noUser") });
		}
	}
	if (inbound?.kind === "m365") {
		// Both go into an address at Microsoft; an application's id is a GUID.
		if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(inbound.tenant)) {
			throw invalid("args", "mail: not a tenant", { message: messages.message("badTenant") });
		}
		if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(inbound.client)) {
			throw invalid("args", "mail: not an application id", { message: messages.message("badClient") });
		}
	}
	if (outbound?.kind === "m365" && inbound?.kind !== "m365") {
		throw invalid("args", "mail: sending through Microsoft 365 needs incoming mail from there too", {
			message: messages.message("m365Only"),
		});
	}
	if (outbound?.kind === "smtp") checkHost(outbound.host);
	if (outbound?.kind === "api") {
		const url = URL.parse(outbound.url);
		const safe = url?.protocol === "https:" || (url?.protocol === "http:" && LOOPBACK.has(url.hostname));
		if (url === null || !safe || url.username !== "" || url.password !== "") {
			throw invalid("args", "mail: not an https address", { message: messages.message("badUrl") });
		}
	}
	return { from: { name: oneLine(from.name, 200), address }, inbound, outbound, sending };
}

/** The person calling; only a person holds Edit. */
function personOf(
	caller: { readonly kind: "person"; readonly person: PersonId } | { readonly kind: "agent" | "server" },
) {
	if (caller.kind !== "person") throw forbidden("mail: only a person signs in to an account");
	return caller.person;
}

export default defineFacet((host, self) => {
	serveStore(host);
	serveWork(host);
	servePages(host);
	fileTypes(self, [EML_TYPE]);
	self.contribute(CredentialFlows, [m365Flow()]);
	serveRequestTypes(self, [SendApproval]);
	thingServer(host, MailboxKind, {
		implement: ({ thing: mailbox, caller, self }) => {
			const store = self.get(MailStore, {});
			const work = self.get(MailWork, { mailbox });
			const secrets = self.get(Secrets, {});
			const runtime = self.registry(ServerRuntime);
			const read = () => self.liveQuery(store.boxes.one, { mailbox }, { first: 1 });
			let row: ReturnType<typeof read> | undefined;
			const theRow = () => {
				row ??= read();
				return row;
			};

			let last: { readonly mail: string; readonly parsed: Promise<Parsed> } | undefined;
			type Parsed = { readonly raw: Uint8Array; readonly parsed: ParsedMail };
			/** Message `mail`'s bytes and what they say; the last one read is kept a while. */
			const open = (mail: string): Promise<Parsed> => {
				if (last?.mail === mail) return last.parsed;
				const parsed = (async () => {
					const raw = await readRaw(runtime.value.dataDir, mailbox, mail);
					if (raw === undefined) throw gone();
					return { raw, parsed: await parseMail(raw) };
				})();
				const mine = { mail, parsed };
				last = mine;
				const drop = () => {
					if (last === mine) last = undefined;
				};
				parsed.catch(drop);
				setTimeout(drop, PARSED_MS).unref();
				return parsed;
			};

			const uploads = new Map<string, { readonly parts: Uint8Array[]; size: number }>();
			const author = caller.kind === "person" ? "person" : "agent";
			/** Refuses a draft answering a message that is not here. */
			const answersHere = async (content: DraftContent, ctx: Parameters<typeof store.mail>[1]) => {
				const { inReplyTo } = content;
				if (inReplyTo !== undefined && (await store.mail({ mailbox, id: inReplyTo }, ctx)) === null) throw gone();
				return content;
			};

			return {
				overview: () => self.derive([theRow()], ([{ rows }]) => overviewOf(rows[0])),
				accounts: () =>
					self.derive([theRow()], ([{ rows }]) => ({
						settings: rows[0]?.settings ?? NO_SETTINGS,
						inboundSecret: (rows[0]?.inboundToken ?? "") !== "",
						outboundSecret: (rows[0]?.outboundToken ?? "") !== "",
						account: rows[0]?.account ?? "",
						maySend: rows[0]?.accountSends ?? false,
					})),

				list: (args, ctx) => store.list({ mailbox, ...args }, ctx),
				readMail: async ({ mail }, ctx) => {
					const row = await store.mail({ mailbox, id: mail }, ctx);
					if (row === null) throw gone();
					const { raw, parsed } = await open(mail);
					return {
						row,
						to: parsed.to,
						cc: parsed.cc,
						replyTo: parsed.replyTo,
						messageId: parsed.messageId,
						text: parsed.text.slice(0, TEXT_MAX),
						html: parsed.html !== "",
						cut: parsed.text.length > TEXT_MAX,
						size: raw.length,
						files: parsed.files
							.slice(0, FILES_MAX)
							.map(({ name, mimeType, bytes }, index) => ({ index, name, mimeType, size: bytes.length })),
					};
				},
				readFile: async ({ mail, index, offset }, ctx) => {
					if ((await store.mail({ mailbox, id: mail }, ctx)) === null) throw gone();
					const { raw, parsed } = await open(mail);
					const bytes = index === undefined ? raw : parsed.files[index]?.bytes;
					if (bytes === undefined) throw gone();
					const part = bytes.subarray(offset, offset + PART_BYTES);
					return { base64: Buffer.from(part).toString("base64"), size: bytes.length };
				},
				drafts: (args, ctx) => store.drafts({ mailbox, ...args }, ctx),
				readDraft: ({ draft }, ctx) => store.draft({ mailbox, draft }, ctx),

				importPart: async ({ upload, base64, last }, ctx) => {
					const one = uploads.get(upload) ?? { parts: [], size: 0 };
					const part = Buffer.from(base64, "base64");
					one.parts.push(part);
					one.size += part.length;
					uploads.delete(upload);
					if (one.size > MESSAGE_BYTES_MAX) {
						throw invalid("args", "mail: the message is over 25 MiB", { message: messages.message("tooLarge") });
					}
					if (last) {
						const { dataDir } = runtime.value;
						const kept = await keepMail(
							store,
							dataDir,
							mailbox,
							{ raw: Buffer.concat(one.parts), receivedAt: undefined, ref: "" },
							ctx,
						);
						if (kept.state === "gone") throw gone();
						return { mail: kept.mail, known: kept.state === "known" };
					}
					uploads.set(upload, one);
					if (uploads.size > UPLOADS_MAX) uploads.delete(uploads.keys().next().value!);
					return null;
				},
				setStatus: ({ mails, status }, ctx) => store.setStatus({ mailbox, mails, status }, ctx),
				setNote: ({ mail, note }, ctx) => store.setNote({ mailbox, id: mail, note }, ctx),
				removeMail: async ({ mail }, ctx) => {
					await store.remove({ mailbox, id: mail }, ctx);
					await removeRaw(runtime.value.dataDir, mailbox, mail);
					return null;
				},
				checkMail: (_args, ctx) => work.check({}, ctx),
				folders: (_args, ctx) => work.folders({}, ctx),
				search: (asked, ctx) => work.search(asked, ctx),
				fetchMail: (args, ctx) => work.fetch(args, ctx),
				flag: (args, ctx) => work.flag(args, ctx),
				moveMail: (args, ctx) => work.move(args, ctx),
				saveDraft: (args, ctx) => work.saveDraft(args, ctx),
				makeDraft: async ({ content }, ctx) =>
					store.makeDraft(
						{
							mailbox,
							by: author,
							content: await answersHere(cleaned(content), ctx),
						},
						ctx,
					),
				changeDraft: async ({ draft, revision, content: asked }, ctx) => {
					const content = cleaned(asked);
					// What it answered from the start may have been removed here since: that is no reason to refuse.
					const before = await store.draft({ mailbox, draft }, ctx);
					if (content.inReplyTo !== before?.inReplyTo) await answersHere(content, ctx);
					return store.changeDraft({ mailbox, draft, revision, by: author, content }, ctx);
				},
				removeDraft: ({ draft }, ctx) => store.removeDraft({ mailbox, draft }, ctx),

				send: (args, ctx) => work.send(args, ctx),
				reject: ({ draft, revision, why }, ctx) => store.reject({ mailbox, draft, revision, why }, ctx),

				setSettings: async (settings, ctx) => {
					const tokens = await store.setSettings({ mailbox, settings: checkedSettings(settings) }, ctx);
					return work.forget({ tokens }, ctx);
				},
				setSecret: async ({ account, secret }, ctx) => {
					const token =
						secret === ""
							? ""
							: await secrets.put({ thing: mailbox, value: new TextEncoder().encode(secret) }, ctx);
					const replaced = await store.setToken({ mailbox, account, token }, ctx);
					return replaced === "" ? null : work.forget({ tokens: [replaced] }, ctx);
				},
				startSignIn: async ({ method }, ctx) => {
					const signIns = await ctx.get(CredentialSignIns, { person: personOf(caller) });
					return signIns.start({ flow: M365_FLOW, method, thing: mailbox }, ctx);
				},
				signIn: async ({ attempt }, ctx) => {
					const { token, metadata } = await saveSignInCredential(
						{ person: personOf(caller), attempt, flow: M365_FLOW, thing: mailbox, binding: "thing" },
						(credential) => {
							// This plugin's own flow made it.
							const value = credential as M365Credential;
							const { tenant, client, account, scope } = value;
							return { value, metadata: { tenant, client, account, sends: sendsWith(scope) } };
						},
						ctx,
					);
					const replaced = await store.keepSignIn({ mailbox, token, ...metadata }, ctx);
					await work.forget({ tokens: [replaced ?? token].filter((one) => one !== "") }, ctx);
					if (replaced === null) {
						throw invalid("args", "mail: the account's settings changed during the sign-in", {
							message: messages.message("m365Changed"),
						});
					}
					return null;
				},
				signOut: async (_args, ctx) => {
					const replaced = await store.setToken({ mailbox, account: "inbound", token: "" }, ctx);
					return replaced === "" ? null : work.forget({ tokens: [replaced] }, ctx);
				},
				testAccount: ({ account }, ctx) => work.test({ account }, ctx),
			};
		},
		making: async ({ thing }, ctx) => {
			await (await ctx.get(MailStore, {})).make({ mailbox: thing }, ctx);
		},
		/** Its rows, its messages on disk and its secrets go with it. Safe to repeat. */
		deleted: async (thing, ctx) => {
			const mailbox = thing as MailboxId;
			await (await ctx.get(MailStore, {})).clear({ mailbox }, ctx);
			await (await ctx.get(MailWork, { mailbox })).clear({}, ctx);
			await (await ctx.get(Secrets, {})).keepOnly({ thing }, ctx);
		},
	});
});
