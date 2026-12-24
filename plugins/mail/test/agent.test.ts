// The agents' tools on a mailbox, with an agent on a faux model (`testHarness`) in a real server: it imports, reads,
// triages, saves an attachment and drafts; it can't send, and what it asks for is sent by a person or not at all.

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type IdOf,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeThing, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type MailboxId, MailboxKind } from "../contract.ts";
import { installed } from "./installed.ts";
import { type LocalServer, mailOf, type SmtpWorld, smtpServer } from "./mail-servers.ts";

/** The built-in plugin whose worker facet gives the agent's tools the machine they work on. */
const ENVIRONMENTS = fileURLToPath(
	new URL("../plugins/environments", import.meta.resolve("@earendil-works/pi-roam/tsconfig.plugin.json")),
);

let plugin: Awaited<ReturnType<typeof installed>>;
let t: TestServer;
let h: TestHarness;
let owner: PagePerson;
let mailbox: MailboxId;
let folder: string;
let smtp: SmtpWorld;
let smtpd: LocalServer;

beforeEach(async () => {
	plugin = await installed();
	folder = await mkdtemp(join(tmpdir(), "mail-agent-"));
	smtp = { mode: "take", taken: [] };
	smtpd = await smtpServer(smtp);
	t = await testServer({ plugins: [plugin.root, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	const machine = await t.host.root(async (ctx) => {
		const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing;
		return (await until(device, (id) => id !== "", within("this machine", ctx))) as IdOf<typeof ThisDevice>;
	}, context);
	const location = { machine, folder: ids.folder(folder) };
	h = await testHarness(t, { plugins: [plugin.root, ENVIRONMENTS], location }, context);
	mailbox = await t.host.root(async (ctx) => {
		await until(
			(await ctx.get(OneThing, { kind: FileVaultKind.name })).thing,
			(id) => id !== "",
			within("the vault", ctx),
		);
		const by = { kind: "person", person: owner.person } as const;
		const made = await makeThing(
			await ctx.get(Things, {}),
			MailboxKind,
			{ workspace: h.workspace, name: "Mail", input: {}, by },
			ctx,
		);
		return made.thing;
	}, context);
	await asOwner(async (ctx) => {
		const box = await ctx.get(MailboxKind.contract, { workspace: h.workspace, thing: mailbox });
		await until(box.overview!, () => box.setSettings !== undefined, within("the owner's Edit", ctx));
		await box.setSettings!(
			{
				from: { name: "", address: "me@example.com" },
				inbound: null,
				sending: true,
				outbound: { kind: "smtp", host: "127.0.0.1", port: smtpd.port, security: "none", user: "" },
			},
			ctx,
		);
	});
	await writeFile(
		join(folder, "in.eml"),
		mailOf(
			{ From: "Ada <ada@example.com>", Subject: "Invoice", "Content-Type": 'multipart/mixed; boundary="b"' },
			[
				"--b",
				"",
				"Please pay.",
				"--b",
				'Content-Disposition: attachment; filename="invoice.txt"',
				"",
				"42 EUR",
				"--b--",
				"",
			].join("\n"),
		),
	);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		await smtpd?.close();
		await plugin?.remove();
		await rm(folder, { recursive: true, force: true });
	}
});

it("imports, reads, triages and saves an attachment, never over a file already there", async () => {
	const result = await script(`
		const { mail } = await box.import({ mailbox, path: "in.eml" });
		const read = await box.read({ mailbox, mail });
		await box.set_status({ mailbox, mails: [mail], status: "todo" });
		await box.set_note({ mailbox, mail, note: "Pay 42 EUR" });
		const one = await box.save_attachment({ mailbox, mail, index: 0 });
		const two = await box.save_attachment({ mailbox, mail, index: 0 });
		const there = await box.save_attachment({ mailbox, mail, index: 0, folder: "taken" });
		const { rows, counts } = await box.list({ mailbox, status: "todo" });
		return { mail, there, more: read.more, cut: read.cut, text: read.text, files: read.attachments.length, one, two, rows, counts };
	`);
	assert.equal(result.text, "Please pay.");
	assert.equal(result.files, 1);
	assert.equal(result.rows[0].note, "Pay 42 EUR");
	assert.equal(result.counts.todo, 1);
	const own = join(folder, ".mail-attachments", result.mail.slice(0, 12));
	assert.equal(result.one.path, join(own, "invoice.txt"));
	assert.equal(result.two.path, join(own, "invoice-2.txt"));
	assert.equal(await readFile(join(folder, ".mail-attachments", ".gitignore"), "utf8"), "*\n");
	assert.equal(result.there.path, join(folder, "taken", "invoice.txt"));
	assert.deepEqual([result.more, result.cut], [false, false]);
	assert.equal((await readFile(result.one.path, "utf8")).trim(), "42 EUR");
});

it("has no way to send: no tool, and no member with any role", async () => {
	const names = await script(`return Object.keys(tools).filter((name) => name.startsWith("rcarmo__mail__"));`);
	assert.ok(names.length > 5);
	assert.deepEqual(
		names.filter((name: string) => /send|approve|reject|secret|setting/.test(name)),
		["rcarmo__mail__mailbox__ask_send"],
	);
	// Its session's agents made Admin of the place: still nothing to send with.
	await asOwner(async (ctx) => {
		const here = await ctx.get(Workspace, { workspace: h.workspace });
		await until(here.state, () => here.setRole !== undefined, within("the owner's Share", ctx));
		await here.setRole!({ party: { kind: "agent", session: h.session }, role: "admin" }, ctx);
	});
	await t.host.root(
		async (ctx) => {
			const box = await ctx.get(MailboxKind.contract, { workspace: h.workspace, thing: mailbox });
			await until(box.overview!, () => true, ctx);
			assert.deepEqual(
				[box.makeDraft !== undefined, box.send, box.reject, box.setSettings, box.setSecret, box.accounts],
				[true, undefined, undefined, undefined, undefined, undefined],
			);
		},
		context,
		{ principal: { kind: "worker", session: h.session } },
	);
});

it("asks nobody to send while an Admin has sending off, and says why there is no account to search", async () => {
	await asOwner(async (ctx) => {
		const box = await ctx.get(MailboxKind.contract, { workspace: h.workspace, thing: mailbox });
		const { settings } = await until(box.accounts!, () => box.setSettings !== undefined, within("Edit", ctx));
		await box.setSettings!({ ...settings, sending: false }, ctx);
	});
	const said = await script(`
		const { id } = await box.create_draft({ mailbox, content: { to: ["ada@example.com"], subject: "Hi", text: "Hi" } });
		const why = (call) => call.then(() => "no refusal", (error) => String(error.message));
		return {
			ask: await why(box.ask_send({ mailbox, draft: id, why: "Please" })),
			search: await why(box.search({ mailbox, query: "invoice" })),
			flag: await why(box.flag({ mailbox, refs: ["imap:1:1:INBOX"] })),
			drafts: (await box.outbox({ mailbox })).rows.length,
		};
	`);
	assert.match(said.ask, /sending is off/);
	assert.match(said.search, /reads no mail account/);
	assert.match(said.flag, /say what to change/);
	assert.equal(said.drafts, 1);
});

it("leaves its name on a draft it changes after a person wrote it", async () => {
	const draft = await asOwner(async (ctx) => {
		const box = await ctx.get(MailboxKind.contract, { workspace: h.workspace, thing: mailbox });
		return box.makeDraft!({ content: { to: ["ada@example.com"], subject: "Hi", text: "Mine" } }, ctx);
	});
	assert.equal(draft.by, "person");
	await script(`
		const content = { to: ["ada@example.com"], subject: "Hi", text: "Not theirs" };
		return await box.change_draft({ mailbox, draft: "${draft.id}", revision: 1, content });
	`);
	await asOwner(async (ctx) => {
		const box = await ctx.get(MailboxKind.contract, { workspace: h.workspace, thing: mailbox });
		assert.equal((await box.readDraft!({ draft: draft.id }, ctx))?.by, "agent");
	});
});

it("asks a person, whose yes sends the draft as it is then", async () => {
	const { asked, id } = await script(`
		const { id } = await box.create_draft({ mailbox, content: { to: ["ada@example.com"], subject: "Paid", text: "Done." } });
		return { id, asked: await box.ask_send({ mailbox, draft: id, why: "The invoice is paid" }) };
	`);
	assert.equal(asked.status, "open");
	assert.equal(smtp.taken.length, 0, "asking sends nothing");
	await asOwner(async (ctx) => {
		const [row] = (await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 10 }, ctx)).rows;
		assert.equal(row?.request, asked.request);
		const request = await ctx.get(Request, { request: asked.request });
		const box = await ctx.get(MailboxKind.contract, { workspace: h.workspace, thing: mailbox });
		// Answering alone sends nothing: the form sends first, as the person.
		assert.equal((await box.readDraft!({ draft: id }, ctx))?.by, "agent");
		assert.equal((await box.send!({ draft: id, revision: 1, from: "me@example.com" }, ctx)).state, "sent");
		await request.answer!({ answer: { sent: true } }, ctx);
	});
	assert.deepEqual(
		smtp.taken.map(({ to }) => to),
		[["ada@example.com"]],
	);
	const { rows } = await script("return await box.outbox({ mailbox });");
	assert.equal(rows[0].state, "sent");
});

/** Runs `code` as the agent's script, with `box` its mailbox tools and `mailbox` the mailbox; what it returns. */
// biome-ignore lint/suspicious/noExplicitAny: a script's JSON, read by the case that wrote it.
async function script(code: string): Promise<any> {
	const before = h.results().length;
	h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code: `
						const mailbox = ${JSON.stringify(mailbox)};
						const box = new Proxy({}, { get: (_, verb) => tools["rcarmo__mail__mailbox__" + verb] });
						${code}
					`,
				}),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go.", context)).status, "done");
	const text = h.results()[before]!.text;
	const start = text.search(/[[{]/);
	try {
		return JSON.parse(text.slice(start));
	} catch {
		throw new Error(`the script failed: ${text}`);
	}
}

async function asOwner<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(owner, context)).root(fn, context);
}
