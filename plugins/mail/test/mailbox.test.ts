// Mailboxes on a real server (`testServer`, the plugin built as a Pi builds it) with stand-in mail servers: triage, the
// import, the IMAP check, and above all what sending needs: a person with Approve, the draft and the sender they read,
// once.

import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { setTimeout } from "node:timers/promises";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeThing, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	type PagePerson,
	person,
	refused,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type DraftContent,
	type ImapSettings,
	type MailboxId,
	MailboxKind,
	type MailSettings,
	PART_BYTES,
} from "../contract.ts";
import { installed } from "./installed.ts";
import { type ImapWorld, imapServer, type LocalServer, mailOf, type SmtpWorld, smtpServer } from "./mail-servers.ts";

type Box = Reference<typeof MailboxKind.contract>;

let plugin: Awaited<ReturnType<typeof installed>>;
let t: TestServer;
let owner: PagePerson;
let pi: WorkspaceId;
let mailbox: MailboxId;
let imap: ImapWorld;
let smtp: SmtpWorld;
let imapd: LocalServer;
let smtpd: LocalServer;

before(async () => {
	plugin = await installed();
	t = await testServer({ plugins: [plugin.root] }, context);
	owner = await machineOwner(t, context);
	await t.host.root(async (ctx) => {
		pi = await (await ctx.get(Things, {})).pi({}, ctx);
		await until(
			(await ctx.get(OneThing, { kind: FileVaultKind.name })).thing,
			(id) => id !== "",
			within("the vault", ctx),
		);
	}, context);
});
after(async () => {
	await t?.close(context);
	await plugin?.remove();
});

beforeEach(async () => {
	imap = { password: "in-secret", validity: 7, mails: [], commands: [] };
	smtp = { mode: "take", taken: [] };
	imapd = await imapServer(imap);
	smtpd = await smtpServer(smtp);
	mailbox = await newMailbox();
});
afterEach(async () => {
	await imapd.close();
	await smtpd.close();
	assert.deepEqual(t.errors, []);
});

const letter = (n: number, more: Record<string, string> = {}) =>
	mailOf(
		{
			From: `Sender ${n} <s${n}@example.com>`,
			To: "me@example.com",
			Subject: `Letter ${n}`,
			Date: `Mon, 05 Oct 2026 10:0${n}:00 +0000`,
			"Message-ID": `<letter-${n}@example.com>`,
			...more,
		},
		`Words of letter ${n}`,
	);

const CONTENT: DraftContent = { to: ["ada@example.com"], subject: "Hello", text: "Dear Ada" };

describe("triage", () => {
	it("imports a message once, lists it, and keeps its status and note", async () => {
		await holding(owner, async (box, ctx) => {
			const first = await importMail(box, letter(1), ctx);
			await importMail(box, letter(2), ctx);
			assert.deepEqual(await importMail(box, letter(1), ctx), { mail: first.mail, known: true });
			const all = await box.list!({ limit: 50 }, ctx);
			assert.deepEqual(
				all.rows.map(({ subject }) => subject),
				["Letter 2", "Letter 1"],
				"the newest first",
			);
			await box.setStatus!({ mails: [first.mail], status: "todo" }, ctx);
			await box.setNote!({ mail: first.mail, note: "Pay the invoice" }, ctx);
			const todo = await box.list!({ status: "todo", limit: 50 }, ctx);
			assert.deepEqual(
				todo.rows.map(({ note }) => note),
				["Pay the invoice"],
			);
			assert.equal((await box.list!({ query: "INVOICE pay", limit: 50 }, ctx)).rows.length, 1);
			assert.equal((await box.list!({ query: "nothing like it", limit: 50 }, ctx)).rows.length, 0);
			await until(box.overview!, ({ counts }) => counts.new === 1 && counts.todo === 1, within("the counts", ctx));
		});
	});

	it("pages a list without a gap or a repeat", async () => {
		await holding(owner, async (box, ctx) => {
			for (let n = 0; n < 5; n += 1) await importMail(box, letter(1, { "X-Copy": String(n) }), ctx);
			const seen: string[] = [];
			for (let more = true; more; ) {
				const after = seen.at(-1);
				const page = await box.list!({ limit: 2, ...(after === undefined ? {} : { after }) }, ctx);
				seen.push(...page.rows.map(({ id }) => id));
				more = page.more;
			}
			assert.equal(seen.length, 5);
			await box.removeMail!({ mail: seen[1]! }, ctx);
			await refused(box.list!({ limit: 2, after: seen[1]! }, ctx), "invalid", "gone");
			assert.equal(new Set(seen).size, 5);
		});
	});

	it("takes a message of several pieces and gives its attachment back byte for byte", async () => {
		const bytes = Buffer.alloc(PART_BYTES * 2 + 17, "abc\u0000");
		const raw = mailOf(
			{ From: "a@example.com", Subject: "Big", "Content-Type": 'multipart/mixed; boundary="b"' },
			[
				"--b",
				"Content-Type: application/octet-stream",
				'Content-Disposition: attachment; filename="big.bin"',
				"Content-Transfer-Encoding: base64",
				"",
				bytes.toString("base64").replace(/.{76}/g, "$&\n"),
				"--b--",
				"",
			].join("\n"),
		);
		await holding(owner, async (box, ctx) => {
			const { mail } = await importMail(box, raw, ctx);
			const read = await box.readMail!({ mail }, ctx);
			assert.deepEqual(read.files, [
				{ index: 0, name: "big.bin", mimeType: "application/octet-stream", size: bytes.length },
			]);
			assert.ok((await fileOf(box, mail, 0, ctx)).equals(bytes));
			assert.ok((await fileOf(box, mail, undefined, ctx)).equals(raw), "the original as it came");
		});
	});

	it("refuses what is no message, and one over the limit", async () => {
		await holding(owner, async (box, ctx) => {
			await refused(importMail(box, Buffer.from("just words"), ctx), "invalid", "notMail");
			await refused(importMail(box, Buffer.alloc(26 * 1024 * 1024, "a"), ctx), "invalid", "tooLarge");
			assert.equal((await box.list!({ limit: 1 }, ctx)).rows.length, 0);
		});
	});

	it("removes a message with its file, and a mailbox with everything", async () => {
		const folder = join(t.dataDir, "mail");
		await holding(owner, async (box, ctx) => {
			const { mail } = await importMail(box, letter(1), ctx);
			await importMail(box, letter(2), ctx);
			const mine = join(folder, encodeURIComponent(mailbox));
			assert.equal((await readdir(mine)).length, 2);
			await box.removeMail!({ mail }, ctx);
			assert.equal((await readdir(mine)).length, 1);
			await refused(box.readMail!({ mail }, ctx), "invalid", "gone");
		});
		await (await t.client(owner, context)).root(async (ctx) => {
			const here = await ctx.get(Workspace, { workspace: pi });
			await until(here.state, () => here.removeThing !== undefined, within("the owner's Pi", ctx));
			await here.removeThing!({ thing: mailbox }, ctx);
		}, context);
		// Its hook runs after the commit that removes it.
		while (existsSync(join(folder, encodeURIComponent(mailbox)))) await setTimeout(10);
	});
});

describe("who may do what", () => {
	it("gives a Viewer the mail to read, a Participant triage and drafts, an Editor the send", async () => {
		const grants = async (role: "viewer" | "participant" | "editor") => {
			const who = await person(t, { name: role, in: [pi], role }, context);
			return holding(who, async (box) => ({
				read: box.list !== undefined,
				write: box.makeDraft !== undefined,
				send: box.send !== undefined,
				accounts: box.setSecret !== undefined,
			}));
		};
		assert.deepEqual(await grants("viewer"), { read: true, write: false, send: false, accounts: false });
		assert.deepEqual(await grants("participant"), { read: true, write: true, send: false, accounts: false });
		assert.deepEqual(await grants("editor"), { read: true, write: true, send: true, accounts: false });
	});
});

describe("the IMAP check", () => {
	beforeEach(() => holding(owner, (box, ctx) => connect(box, ctx)));

	it("fetches each message once, without changing anything on the server", async () => {
		imap.mails = [1, 2].map((uid) => ({ uid, raw: letter(uid) }));
		await holding(owner, async (box, ctx) => {
			assert.deepEqual(await box.checkMail!({}, ctx), { added: 2, skipped: 0 });
			imap.mails.push({ uid: 3, raw: letter(3) });
			assert.deepEqual(await box.checkMail!({}, ctx), { added: 1, skipped: 0 });
			assert.deepEqual(await box.checkMail!({}, ctx), { added: 0, skipped: 0 });
			assert.equal((await box.list!({ limit: 10 }, ctx)).rows.length, 3);
		});
		const fetched = imap.commands.filter((command) => /BODY.*\[\]/i.test(command));
		assert.equal(fetched.length, 3, "one body each");
		assert.ok(
			fetched.every((command) => /BODY\.PEEK\[\]/i.test(command)),
			"read without marking",
		);
		assert.ok(!imap.commands.some((command) => /^(UID )?(SELECT|STORE|COPY|MOVE|EXPUNGE|APPEND)/i.test(command)));
	});

	it("starts over when the folder was made anew, keeping what it has", async () => {
		imap.mails = [1, 2].map((uid) => ({ uid, raw: letter(uid) }));
		await holding(owner, async (box, ctx) => {
			await box.checkMail!({}, ctx);
			imap.validity = 8;
			imap.mails = [
				{ uid: 1, raw: letter(2) },
				{ uid: 2, raw: letter(4) },
			];
			assert.deepEqual(await box.checkMail!({}, ctx), { added: 1, skipped: 0 });
		});
	});

	it("passes over a message it can't read, and goes on", async () => {
		imap.mails = [
			{ uid: 1, raw: Buffer.from("no headers at all") },
			{ uid: 2, raw: letter(2) },
		];
		await holding(owner, async (box, ctx) => {
			assert.deepEqual(await box.checkMail!({}, ctx), { added: 1, skipped: 1 });
			await until(box.overview!, ({ checkError }) => checkError.includes("skipped"), within("the note", ctx));
		});
	});

	it("says why a sign-in failed, and keeps saying it until a check works", async () => {
		imap.password = "changed";
		await holding(owner, async (box, ctx) => {
			await refused(box.checkMail!({}, ctx), "invalid", "connectionFailed");
			await refused(box.testAccount!({ account: "inbound" }, ctx), "invalid", "connectionFailed");
			await until(box.overview!, ({ checkError }) => /Wrong user name/.test(checkError), within("the error", ctx));
			imap.password = "in-secret";
			await box.testAccount!({ account: "inbound" }, ctx);
			await box.checkMail!({}, ctx);
			await until(box.overview!, ({ checkError }) => checkError === "", within("no error", ctx));
		});
	});

	it("does not let one message that never downloads hold up the ones after it", async () => {
		imap.mails = [
			{ uid: 1, raw: letter(1) },
			{ uid: 2, raw: letter(2), lost: true },
			{ uid: 3, raw: letter(3) },
		];
		await holding(owner, async (box, ctx) => {
			assert.deepEqual(await box.checkMail!({}, ctx), { added: 2, skipped: 1 });
			assert.deepEqual(await box.checkMail!({}, ctx), { added: 0, skipped: 0 }, "it is behind the mailbox now");
			// Nothing after it downloads, so the server may be at fault: it is tried again.
			imap.mails.push({ uid: 4, raw: letter(4), lost: true });
			await refused(box.checkMail!({}, ctx), "invalid", "connectionFailed");
			imap.mails[3]!.lost = false;
			assert.deepEqual(await box.checkMail!({}, ctx), { added: 1, skipped: 0 });
		});
	});

	it("fetches a message again whose download the network cut short", async () => {
		imap.mails = [
			{ uid: 1, raw: letter(1) },
			{ uid: 2, raw: letter(2), lost: "once" },
			{ uid: 3, raw: letter(3) },
		];
		await holding(owner, async (box, ctx) => {
			assert.deepEqual(await box.checkMail!({}, ctx), { added: 3, skipped: 0 });
			assert.deepEqual(await box.checkMail!({}, ctx), { added: 0, skipped: 0 });
		});
	});

	it("stops checking by itself once the server keeps refusing the sign-in, until it works or is set anew", async () => {
		await holding(owner, async (box, ctx) => {
			const fail = () => refused(box.checkMail!({}, ctx), "invalid", "connectionFailed");
			const paused = (is: boolean) => until(box.overview!, (now) => now.paused === is, within(`paused: ${is}`, ctx));
			const refusedThrice = async () => {
				await fail();
				await fail();
				assert.equal((await now(box.overview!, ctx)).paused, false);
				await fail();
				await paused(true);
			};
			imap.password = "changed";
			await refusedThrice();
			await box.setSecret!({ account: "inbound", secret: "changed" }, ctx);
			await paused(false);
			imap.password = "changed again";
			await refusedThrice();
			imap.password = "changed";
			// It signs in, though it has to skip a message.
			imap.mails = [{ uid: 1, raw: Buffer.from("no headers at all") }];
			assert.deepEqual(await box.checkMail!({}, ctx), { added: 0, skipped: 1 });
			await paused(false);
			imap.refusal = "NO [ALERT] Too many simultaneous connections. (Failure)";
			await fail();
			await fail();
			delete imap.refusal;
			await box.checkMail!({}, ctx);
			imap.refusal = "NO Login failed";
			await fail();
			assert.equal((await now(box.overview!, ctx)).paused, false, "counted from the check that worked");
		});
	});

	it("goes on checking when the server is busy, at fault, going away or gone", async () => {
		await holding(owner, async (box, ctx) => {
			const fail = () => refused(box.checkMail!({}, ctx), "invalid", "connectionFailed");
			for (const refusal of [
				"* BYE Server shutting down, try again later",
				"NO [LIMIT] Rate limit hit.",
				"NO [SERVERBUG] Internal error",
				"NO [UNAVAILABLE] Temporary authentication failure",
			]) {
				imap.refusal = refusal;
				await fail();
			}
			await imapd.close();
			for (let n = 0; n < 3; n += 1) await fail();
			await until(box.overview!, (one) => one.checkError !== "", within("the error", ctx));
			assert.equal((await now(box.overview!, ctx)).paused, false);
			imapd = await imapServer(imap);
		});
	});

	it("runs one check for two asked at once", async () => {
		const gate = Promise.withResolvers<void>();
		imap.gate = gate.promise;
		imap.mails = [{ uid: 1, raw: letter(1) }];
		await holding(owner, async (box, ctx) => {
			const both = [box.checkMail!({}, ctx), box.checkMail!({}, ctx)];
			gate.resolve();
			assert.deepEqual(await Promise.all(both), [
				{ added: 1, skipped: 0 },
				{ added: 1, skipped: 0 },
			]);
		});
		assert.equal(imap.commands.filter((command) => command.startsWith("LOGIN")).length, 1);
	});
});

describe("the accounts", () => {
	it("never shows a secret, and forgets it when the server it was given for changes", async () => {
		await holding(owner, async (box, ctx) => {
			await connect(box, ctx);
			const kept = await until(box.accounts!, ({ inboundSecret }) => inboundSecret, within("the secret", ctx));
			assert.ok(!JSON.stringify(kept).includes("in-secret"));
			const settings = settingsOf();
			await box.setSettings!({ ...settings, inbound: { ...imapOf(settings), folder: "Other" } }, ctx);
			assert.equal((await now(box.accounts!, ctx)).inboundSecret, true, "the same account's other folder");
			await box.setSettings!({ ...settings, inbound: { ...imapOf(settings), host: "localhost" } }, ctx);
			const moved = await until(box.accounts!, ({ inboundSecret }) => !inboundSecret, within("forgotten", ctx));
			assert.equal(moved.outboundSecret, true, "the other account's stays");
			await refused(box.checkMail!({}, ctx), "invalid", "noPassword");
		});
	});

	it("refuses a server name and an API address that are none", async () => {
		await holding(owner, async (box, ctx) => {
			const settings = settingsOf();
			for (const host of ["https://imap.example.com", "a b", "imap.example.com/x", "-x"]) {
				await refused(
					box.setSettings!({ ...settings, inbound: { ...imapOf(settings), host } }, ctx),
					"invalid",
					"badHost",
				);
			}
			for (const url of ["http://api.example.com/", "https://user:pw@example.com/", "file:///etc/passwd", "x"]) {
				await refused(box.setSettings!({ ...settings, outbound: { kind: "api", url } }, ctx), "invalid", "badUrl");
			}
		});
	});
});

describe("sending", () => {
	beforeEach(() => holding(owner, (box, ctx) => connect(box, ctx)));

	it("sends an approved draft once, as it was read", async () => {
		await holding(owner, async (box, ctx) => {
			const draft = await box.makeDraft!(
				{ content: { ...CONTENT, cc: ["bob@example.com", "ADA@example.com"], bcc: ["eve@example.com"] } },
				ctx,
			);
			assert.deepEqual(
				[draft.state, draft.revision, draft.by, draft.cc],
				["draft", 1, "person", ["bob@example.com"]],
			);
			await until(box.overview!, ({ waitingDrafts }) => waitingDrafts === 1, within("one waiting", ctx));
			const sent = await box.send!({ draft: draft.id, revision: 1, from: "me@example.com" }, ctx);
			assert.deepEqual([sent.state, sent.detail], ["sent", ""]);
			await refused(
				box.send!({ draft: draft.id, revision: 1, from: "me@example.com" }, ctx),
				"invalid",
				"draftNotOpen",
			);
			await refused(
				box.changeDraft!({ draft: draft.id, revision: 1, content: CONTENT }, ctx),
				"invalid",
				"draftNotOpen",
			);
			await until(box.overview!, ({ waitingDrafts }) => waitingDrafts === 0, within("none waiting", ctx));
		});
		assert.equal(smtp.taken.length, 1);
		const [mail] = smtp.taken;
		assert.deepEqual(mail!.to, ["ada@example.com", "bob@example.com", "eve@example.com"]);
		assert.match(mail!.text, /^From: Me <me@example\.com>$/m);
		assert.match(mail!.text, /^Subject: Hello$/m);
		assert.match(mail!.text, /Dear Ada/);
		assert.doesNotMatch(mail!.text, /eve@example\.com/, "a Bcc is told to nobody");
	});

	it("sends once when two people approve at the same moment", async () => {
		const gate = Promise.withResolvers<void>();
		smtp.gate = gate.promise;
		await holding(owner, async (box, ctx) => {
			const { id } = await box.makeDraft!({ content: CONTENT }, ctx);
			const send = () => box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx);
			const both = Promise.allSettled([send(), send()]);
			gate.resolve();
			assert.deepEqual((await both).map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
		});
		assert.equal(smtp.taken.length, 1);
	});

	it("refuses a draft or a sender that changed since it was read", async () => {
		await holding(owner, async (box, ctx) => {
			const { id } = await box.makeDraft!({ content: CONTENT }, ctx);
			const changed = await box.changeDraft!(
				{ draft: id, revision: 1, content: { ...CONTENT, to: ["mallory@example.com"] } },
				ctx,
			);
			assert.equal(changed.revision, 2);
			await refused(box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx), "invalid", "draftChanged");
			await refused(box.changeDraft!({ draft: id, revision: 1, content: CONTENT }, ctx), "invalid", "draftChanged");
			await box.setSettings!({ ...settingsOf(), from: { name: "", address: "new@example.com" } }, ctx);
			await refused(box.send!({ draft: id, revision: 2, from: "me@example.com" }, ctx), "invalid", "senderChanged");
			assert.equal((await box.readDraft!({ draft: id }, ctx))?.state, "draft", "still open");
		});
		assert.equal(smtp.taken.length, 0);
	});

	it("answers only a message kept here, also when a draft is changed", async () => {
		await holding(owner, async (box, ctx) => {
			const { mail } = await importMail(box, letter(1), ctx);
			const { id } = await box.makeDraft!({ content: { ...CONTENT, inReplyTo: mail } }, ctx);
			const change = (revision: number, inReplyTo: string) =>
				box.changeDraft!({ draft: id, revision, content: { ...CONTENT, inReplyTo } }, ctx);
			await refused(change(1, "b".repeat(64)), "invalid");
			await box.removeMail!({ mail }, ctx);
			assert.equal((await change(1, mail)).inReplyTo, mail, "what it answered from the start may be gone");
		});
	});

	it("says a refused message was not sent, and sends it when a person tries again", async () => {
		smtp.mode = "refuse";
		await holding(owner, async (box, ctx) => {
			const { id } = await box.makeDraft!({ content: CONTENT }, ctx);
			const failed = await box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx);
			assert.equal(failed.state, "failed");
			assert.match(failed.detail, /refused as spam/);
			smtp.mode = "take";
			assert.equal((await box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx)).state, "sent");
		});
		assert.equal(smtp.taken.length, 1);
	});

	it("says it can't know when the connection is lost after the message, and never tries again by itself", async () => {
		smtp.mode = "lost";
		await holding(owner, async (box, ctx) => {
			const { id } = await box.makeDraft!({ content: CONTENT }, ctx);
			const lost = await box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx);
			assert.equal(lost.state, "unknown");
			assert.equal(smtp.taken.length, 1);
			smtp.mode = "take";
			await box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx);
		});
		const ids = smtp.taken.map(({ text }) => /^Message-ID: (.*)$/im.exec(text)?.[1]);
		assert.equal(ids[0], ids[1], "a receiver can tell the second is the first again");
	});

	it("says nothing was sent when the server can't be reached", async () => {
		await holding(owner, async (box, ctx) => {
			const { id } = await box.makeDraft!({ content: CONTENT }, ctx);
			await smtpd.close();
			const failed = await box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx);
			smtpd = await smtpServer(smtp);
			assert.equal(failed.state, "failed");
			assert.match(failed.detail, /ECONNREFUSED/);
		});
	});

	it("names the recipients a server refused of a message it sent", async () => {
		smtp.unknown = "gone@example.com";
		await holding(owner, async (box, ctx) => {
			const { id } = await box.makeDraft!({ content: { ...CONTENT, cc: ["gone@example.com"] } }, ctx);
			const sent = await box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx);
			assert.deepEqual([sent.state, sent.detail], ["sent", "Refused for gone@example.com"]);
		});
	});

	it("keeps a reply in its thread", async () => {
		await holding(owner, async (box, ctx) => {
			const { mail } = await importMail(box, letter(1, { References: "<zero@example.com>" }), ctx);
			const { id } = await box.makeDraft!({ content: { ...CONTENT, inReplyTo: mail } }, ctx);
			await box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx);
			await refused(box.makeDraft!({ content: { ...CONTENT, inReplyTo: "0".repeat(32) } }, ctx), "invalid", "gone");
		});
		assert.match(smtp.taken[0]!.text, /^In-Reply-To: <letter-1@example\.com>$/m);
		assert.match(smtp.taken[0]!.text, /^References: <zero@example\.com>\s+<letter-1@example\.com>$/m);
	});

	it("writes no header from what an address or a subject smuggles in", async () => {
		await holding(owner, async (box, ctx) => {
			for (const to of [
				"a@example.com\r\nBcc: x@example.com",
				"a@example.com,b@example.com",
				"Ada <a@example.com>",
				"nobody",
			]) {
				await refused(box.makeDraft!({ content: { ...CONTENT, to: [to] } }, ctx), "invalid", "badAddress");
			}
			const { id } = await box.makeDraft!({ content: { ...CONTENT, subject: "Hi\r\nBcc: x@example.com" } }, ctx);
			await box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx);
		});
		assert.deepEqual(smtp.taken[0]!.to, ["ada@example.com"]);
		assert.doesNotMatch(smtp.taken[0]!.text, /^Bcc:/im);
	});

	it("closes a rejected draft", async () => {
		await holding(owner, async (box, ctx) => {
			const { id } = await box.makeDraft!({ content: CONTENT }, ctx);
			await box.reject!({ draft: id, revision: 1, why: "Wrong tone" }, ctx);
			const row = await box.readDraft!({ draft: id }, ctx);
			assert.deepEqual([row?.state, row?.detail], ["rejected", "Wrong tone"]);
			await refused(box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx), "invalid", "draftNotOpen");
		});
	});

	it("needs an account, a sender and a password", async () => {
		await holding(owner, async (box, ctx) => {
			const { id } = await box.makeDraft!({ content: CONTENT }, ctx);
			const send = () => box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx);
			await box.setSecret!({ account: "outbound", secret: "" }, ctx);
			await refused(send(), "invalid", "noPassword");
			await box.setSettings!({ ...settingsOf(), outbound: null }, ctx);
			await refused(send(), "invalid", "noAccount");
			await box.setSettings!({ ...settingsOf(), from: { name: "", address: "" } }, ctx);
			await refused(send(), "invalid", "noSender");
		});
	});
});

describe("sending through an HTTP API", () => {
	it("posts an approved draft with its key, and tells a refusal from an answer that says nothing", async () => {
		const got: { readonly headers: IncomingHttpHeaders; readonly body: string }[] = [];
		let status = 200;
		const api = createServer(async (request, response) => {
			got.push({ headers: request.headers, body: await text(request) });
			response.writeHead(status).end(status === 200 ? '{"id":"1"}' : '{"message":"domain is not verified"}');
		});
		api.listen(0, "127.0.0.1");
		await once(api, "listening");
		const url = `http://127.0.0.1:${(api.address() as { port: number }).port}/emails`;
		await holding(owner, async (box, ctx) => {
			await box.setSettings!({ ...settingsOf(), inbound: null, outbound: { kind: "api", url } }, ctx);
			await box.setSecret!({ account: "outbound", secret: "re_key" }, ctx);
			const { id } = await box.makeDraft!({ content: { ...CONTENT, bcc: ["eve@example.com"] } }, ctx);
			const send = async () => (await box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx)).state;
			status = 422;
			assert.equal(await send(), "failed");
			assert.match((await box.readDraft!({ draft: id }, ctx))!.detail, /HTTP 422: .*domain is not verified/);
			status = 502;
			assert.equal(await send(), "unknown");
			status = 200;
			assert.equal(await send(), "sent");
		});
		api.close();
		assert.equal(got[0]!.headers.authorization, "Bearer re_key");
		assert.equal(new Set(got.map(({ headers }) => headers["idempotency-key"])).size, 1, "one key for one message");
		assert.deepEqual(JSON.parse(got[0]!.body), {
			from: '"Me" <me@example.com>',
			to: ["ada@example.com"],
			bcc: ["eve@example.com"],
			subject: "Hello",
			text: "Dear Ada",
		});
	});
});

describe("a restart", () => {
	it("calls a send it cut short unconfirmed, and never sends it by itself", async () => {
		const gate = Promise.withResolvers<void>();
		smtp.gate = gate.promise;
		let id = "";
		await holding(owner, async (box, ctx) => {
			await connect(box, ctx);
			({ id } = await box.makeDraft!({ content: CONTENT }, ctx));
			box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx).catch(() => {});
			for (;;) if ((await box.readDraft!({ draft: id }, ctx))?.state === "sending") break;
		});
		t = await t.restart(context);
		gate.resolve();
		await holding(owner, async (box, ctx) => {
			await until(box.overview!, () => true, ctx);
			for (;;) if ((await box.readDraft!({ draft: id }, ctx))?.state !== "sending") break;
			assert.equal((await box.readDraft!({ draft: id }, ctx))?.state, "unknown");
			assert.equal((await now(box.accounts!, ctx)).outboundSecret, true, "the password is still there");
		});
		assert.ok(smtp.taken.length <= 1);
	});
});

describe("the mail account", () => {
	beforeEach(() => {
		imap.mails = [1, 2, 3].map((uid) => ({ uid, raw: letter(uid), flags: new Set(uid === 1 ? ["\\Seen"] : []) }));
	});

	it("searches it page by page, marking nothing", async () => {
		await holding(owner, async (box, ctx) => {
			await connect(box, ctx);
			const first = await box.search!({ limit: 2 }, ctx);
			assert.deepEqual(
				first.rows.map(({ subject, unread, mail }) => [subject, unread, mail]),
				[
					["Letter 3", true, null],
					["Letter 2", true, null],
				],
			);
			assert.equal(first.rows[0]!.from.address, "s3@example.com");
			const rest = await box.search!({ limit: 2, after: first.next }, ctx);
			assert.deepEqual(
				rest.rows.map(({ subject }) => subject),
				["Letter 1"],
			);
			assert.equal(rest.next, "");

			await box.search!(
				{ query: 'two "words"', from: "zoë", since: "2026-10-05", before: "2027-01-02", unread: true, limit: 5 },
				ctx,
			);
			const asked = imap.commands.filter((command) => /^UID SEARCH/.test(command)).at(-1);
			assert.equal(
				asked,
				'UID SEARCH CHARSET UTF-8 ALL TEXT "two" TEXT "\\"words\\"" FROM {4}|zoë SINCE 5-Oct-2026 BEFORE 2-Jan-2027 UNSEEN',
			);
			imap.validity = 8;
			await refused(box.search!({ limit: 2, after: first.next }, ctx), "invalid", "goneThere");
		});
		assert.ok(!imap.commands.some((command) => /^(SELECT|UID (STORE|MOVE))/.test(command)));
		assert.ok(!imap.commands.some((command) => /BODY\[/.test(command)), "only PEEK");
	});

	it("fetches one here, then flags and moves it there, and the copy follows", async () => {
		await holding(owner, async (box, ctx) => {
			await connect(box, ctx);
			const { rows } = await box.search!({ limit: 1 }, ctx);
			const { ref } = rows[0]!;
			const { mail, known } = await box.fetchMail!({ ref }, ctx);
			assert.equal(known, false);
			assert.deepEqual(await box.fetchMail!({ ref }, ctx), { mail, known: true });
			assert.equal((await box.search!({ limit: 1 }, ctx)).rows[0]!.mail, mail);
			assert.equal((await box.readMail!({ mail }, ctx)).row.ref, ref);

			await box.flag!({ refs: [ref], read: true, flagged: true }, ctx);
			assert.deepEqual([...imap.mails[2]!.flags!].sort(), ["\\Flagged", "\\Seen"]);
			await box.flag!({ refs: [ref], flagged: false }, ctx);
			assert.deepEqual([...imap.mails[2]!.flags!], ["\\Seen"]);

			const folders = await box.folders!({}, ctx);
			assert.deepEqual(
				folders.map(({ name, role }) => [name, role]),
				[
					["INBOX", "inbox"],
					["Entwürfe", "drafts"],
					["Archive", "archive"],
				],
			);
			const [now] = await box.moveMail!({ refs: [ref], folder: "Archive" }, ctx);
			assert.equal(now, "imap:7:103:Archive");
			assert.equal(imap.mails.length, 2);
			assert.equal((await box.readMail!({ mail }, ctx)).row.ref, now);
			await refused(box.flag!({ refs: ["m365:x"], read: true }, ctx), "invalid", "goneThere");
			imap.validity = 9;
			await refused(box.flag!({ refs: [rows[0]!.ref], read: true }, ctx), "invalid", "goneThere");
		});
	});

	it("follows the messages that moved when the rest of a move is refused", async () => {
		await holding(owner, async (box, ctx) => {
			await connect(box, ctx);
			const { rows } = await box.search!({ limit: 1 }, ctx);
			const inbox = rows[0]!.ref;
			const { mail } = await box.fetchMail!({ ref: inbox }, ctx);
			imap.mails.push({ uid: 9, raw: letter(9), lost: true });
			const other = inbox.replace(/:\d+:INBOX$/, ":9:Archive");
			assert.notEqual(other, inbox);
			await refused(box.moveMail!({ refs: [inbox, other], folder: "Archive" }, ctx), "invalid", "connectionFailed");
			assert.equal((await box.readMail!({ mail }, ctx)).row.ref, "imap:7:103:Archive");
		});
	});

	it("puts a draft in the account's Drafts folder, its blind copies kept", async () => {
		await holding(owner, async (box, ctx) => {
			await connect(box, ctx);
			const content = { to: ["a@example.com"], bcc: ["b@example.com"], subject: "Grüße", text: "Hello ö" };
			const row = await box.makeDraft!({ content }, ctx);
			await refused(box.saveDraft!({ draft: row.id, revision: 2 }, ctx), "invalid", "draftChanged");
			await box.saveDraft!({ draft: row.id, revision: row.revision }, ctx);
			assert.equal((await box.readDraft!({ draft: row.id }, ctx))!.state, "draft");
		});
		const [saved] = imap.saved!;
		assert.equal(saved!.command, 'APPEND "Entw&APw-rfe" (\\Draft \\Seen)');
		assert.match(saved!.raw, /^Bcc: b@example.com$/im);
		assert.match(saved!.raw, /^Subject: =\?UTF-8\?/m);
		assert.deepEqual(smtp.taken, []);
	});

	it("is closed to whoever only reads the mailbox", async () => {
		const viewer = await person(t, { name: "Vera", in: [pi], role: "viewer" }, context);
		await holding(viewer, async (box) => {
			assert.ok(box.list !== undefined);
			for (const member of ["folders", "search", "fetchMail", "flag", "moveMail", "saveDraft"] as const) {
				assert.ok(box[member] === undefined, member);
			}
		});
	});
});

it("sends nothing until an Admin turns sending on", async () => {
	await holding(owner, async (box, ctx) => {
		await connect(box, ctx);
		await box.setSettings!({ ...settingsOf(), sending: false }, ctx);
		const row = await box.makeDraft!({ content: { to: ["a@example.com"], subject: "Hi", text: "Hi" } }, ctx);
		const send = () => box.send!({ draft: row.id, revision: row.revision, from: "me@example.com" }, ctx);
		await refused(send(), "invalid", "sendingOff");
		assert.equal((await box.readDraft!({ draft: row.id }, ctx))!.state, "draft");
		assert.deepEqual(smtp.taken, []);
		await box.setSettings!(settingsOf(), ctx);
		assert.equal((await send()).state, "sent");
	});
});

/** The accounts of the stand-in servers. */
function settingsOf(): MailSettings {
	return {
		from: { name: "Me", address: "me@example.com" },
		inbound: {
			kind: "imap",
			host: "127.0.0.1",
			port: imapd.port,
			security: "none",
			user: "me",
			folder: "INBOX",
			minutes: 0,
		},
		outbound: { kind: "smtp", host: "127.0.0.1", port: smtpd.port, security: "none", user: "me" },
		sending: true,
	};
}

function imapOf({ inbound }: MailSettings): ImapSettings {
	assert.ok(inbound?.kind === "imap");
	return inbound;
}

/** Connects the mailbox to them. */
async function connect(box: Box, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	await box.setSettings!(settingsOf(), ctx);
	await box.setSecret!({ account: "inbound", secret: "in-secret" }, ctx);
	await box.setSecret!({ account: "outbound", secret: "out-secret" }, ctx);
}

async function newMailbox(): Promise<MailboxId> {
	return t.host.root(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const made = await makeThing(
			await ctx.get(Things, {}),
			MailboxKind,
			{ workspace: pi, name: "Mail", input: {}, by },
			ctx,
		);
		return made.thing;
	}, context);
}

/** Runs `fn` with the mailbox held by `who`, over their own link. */
async function holding<T>(who: PagePerson, fn: (box: Box, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await t.client(who, context);
	return client.root(
		async (ctx) => fn(await ctx.get(MailboxKind.contract, { workspace: pi, thing: mailbox }), ctx),
		context,
	);
}

/** The value `source` has once it was read. */
async function now<T>(source: Parameters<typeof until<T>>[0], ctx: Ctx<PiRoamPrincipal>): Promise<T> {
	return until(source, () => true, ctx);
}

async function importMail(box: Box, raw: Buffer, ctx: Ctx<PiRoamPrincipal>) {
	for (let at = 0; ; at += PART_BYTES) {
		const last = at + PART_BYTES >= raw.length;
		const base64 = raw.subarray(at, at + PART_BYTES).toString("base64");
		const kept = await box.importPart!({ upload: "one", base64, last }, ctx);
		if (kept !== null) return kept;
		assert.ok(!last);
	}
}

async function fileOf(box: Box, mail: string, index: number | undefined, ctx: Ctx<PiRoamPrincipal>): Promise<Buffer> {
	const parts: Buffer[] = [];
	for (let at = 0, size = 1; at < size; at += PART_BYTES) {
		const part = await box.readFile!({ mail, offset: at, ...(index === undefined ? {} : { index }) }, ctx);
		size = part.size;
		parts.push(Buffer.from(part.base64, "base64"));
	}
	return Buffer.concat(parts);
}
