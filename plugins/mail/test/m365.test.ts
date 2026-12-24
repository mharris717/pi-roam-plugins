// A Microsoft 365 mailbox on a real server, against a stand-in of Microsoft's sign-in server and Graph: the sign-in with
// a code, new mail, searching and filing, and sending, which takes both an Admin and the person's own permission.

import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { CredentialSignIn } from "@earendil-works/pi-roam/v1/auth";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeThing, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	type PagePerson,
	refused,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type MailboxId, MailboxKind, type MailSettings } from "../contract.ts";
import { installed } from "./installed.ts";
import { mailOf } from "./mail-servers.ts";
import { type MicrosoftWorld, microsoft, microsoftWorld } from "./microsoft.ts";

type Box = Reference<typeof MailboxKind.contract>;

let plugin: Awaited<ReturnType<typeof installed>>;
let t: TestServer;
let owner: PagePerson;
let pi: WorkspaceId;
let mailbox: MailboxId;
const world: MicrosoftWorld = microsoftWorld();
let server: Awaited<ReturnType<typeof microsoft>>;

before(async () => {
	server = await microsoft(world);
	process.env.PI_ROAM_MAIL_M365_LOGIN = server.url;
	process.env.PI_ROAM_MAIL_GRAPH = `${server.url}/v1.0`;
	plugin = await installed();
	t = await testServer({ plugins: [plugin.root] }, context);
	owner = await machineOwner(t, context);
	await t.host.root(async (ctx) => {
		pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const vault = await ctx.get(OneThing, { kind: FileVaultKind.name });
		await until(vault.thing, (id) => id !== "", within("the vault", ctx));
	}, context);
});
after(async () => {
	await t?.close(context);
	await server?.close();
	await plugin?.remove();
});

beforeEach(async () => {
	Object.assign(world, { ...microsoftWorld(), sendStatus: undefined });
	mailbox = await t.host.root(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const made = { workspace: pi, name: "Work", input: {}, by };
		return (await makeThing(await ctx.get(Things, {}), MailboxKind, made, ctx)).thing;
	}, context);
});
afterEach(() => assert.deepEqual(t.errors, []));

const SETTINGS: MailSettings = {
	from: { name: "Ada", address: "" },
	inbound: {
		kind: "m365",
		tenant: "contoso.example",
		client: "11111111-2222-3333-4444-555555555555",
		folder: "INBOX",
		minutes: 0,
	},
	outbound: { kind: "m365" },
	sending: false,
};

function put(n: number, more: Partial<MicrosoftWorld["mails"][number]> = {}): void {
	const subject = `Letter ${n}`;
	const from = { name: `Sender ${n}`, address: `s${n}@example.com` };
	const receivedAt = `2026-10-05T10:0${n}:00Z`;
	const head = {
		From: `${from.name} <${from.address}>`,
		Subject: subject,
		Date: receivedAt,
		"Message-ID": `<m${n}@x.example>`,
	};
	world.mails.push({
		id: `id-${n}`,
		folder: "f-inbox",
		raw: mailOf(head, `Body ${n}`),
		from,
		subject,
		receivedAt,
		isRead: false,
		flagged: false,
		...more,
	});
}

/** Signs the mailbox in as the stand-in's account. */
async function signIn(box: Box, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const attempt = await box.startSignIn!({ method: "device" }, ctx);
	const mine = await ctx.get(CredentialSignIn, {});
	await until(
		mine.attempt,
		(now) => now?.attempt === attempt && now.notices.some((notice) => notice.type === "device_code"),
		within("the code", ctx),
	);
	world.answer = "agree";
	await until(mine.attempt, (now) => now?.status === "done", within("the sign-in", ctx));
	await box.signIn!({ attempt }, ctx);
}

it("signs in with a code, and fetches each new message once", async () => {
	put(1);
	put(2);
	await holding(async (box, ctx) => {
		await box.setSettings!(SETTINGS, ctx);
		await refused(box.checkMail!({}, ctx), "invalid", "m365SignedOut");
		await signIn(box, ctx);
		const kept = await until(box.accounts!, ({ account }) => account !== "", within("the account", ctx));
		assert.equal(kept.account, "ada@contoso.example");
		assert.equal(kept.maySend, false);
		assert.equal(kept.settings.from.address, "ada@contoso.example");
		assert.ok(!JSON.stringify(kept).includes("refresh-"));
		const asked = world.requests.find(({ path }) => path.endsWith("devicecode"));
		assert.equal(new URLSearchParams(asked!.body).get("scope"), "offline_access User.Read Mail.ReadWrite");

		assert.deepEqual(await box.checkMail!({}, ctx), { added: 2, skipped: 0 });
		// In the same second as the last one, and later.
		put(3, { receivedAt: "2026-10-05T10:02:00Z" });
		put(4);
		const [first] = (await box.list!({ limit: 1 }, ctx)).rows;
		await box.removeMail!({ mail: first!.id }, ctx);
		assert.deepEqual(await box.checkMail!({}, ctx), { added: 2, skipped: 0 }, "the one removed stays away");
		assert.deepEqual(await box.checkMail!({}, ctx), { added: 0, skipped: 0 });
		assert.ok(world.mails.every(({ isRead }) => !isRead));
		assert.ok(!world.requests.some(({ method }) => method === "PATCH"));
	});
});

it("gets a new access token when the last is refused, and says when the sign-in ended", async () => {
	put(1);
	await holding(async (box, ctx) => {
		await box.setSettings!(SETTINGS, ctx);
		await signIn(box, ctx);
		await box.checkMail!({}, ctx);
		for (let round = 0; round < 2; round += 1) {
			world.tokens.clear();
			await box.checkMail!({}, ctx);
		}
		world.tokens.clear();
		world.refresh = "revoked";
		for (let n = 0; n < 3; n += 1) await refused(box.checkMail!({}, ctx), "invalid", "connectionFailed");
		await until(
			box.overview!,
			({ checkError, paused }) => /Sign in again/.test(checkError) && paused,
			within("the error", ctx),
		);
		await box.signOut!({}, ctx);
		await until(box.accounts!, ({ account, inboundSecret }) => account === "" && !inboundSecret, within("out", ctx));
	});
});

it("searches by fields and by words, and files", async () => {
	for (const n of [1, 2, 3, 4]) put(n, { isRead: n === 4 });
	world.pageSize = 2;
	await holding(async (box, ctx) => {
		await box.setSettings!(SETTINGS, ctx);
		await signIn(box, ctx);
		const subjects = (page: { rows: { subject: string }[] }) => page.rows.map(({ subject }) => subject);
		const first = await box.search!({ unread: true, limit: 2 }, ctx);
		assert.deepEqual(subjects(first), ["Letter 3", "Letter 2"]);
		assert.deepEqual(subjects(await box.search!({ limit: 2, after: first.next }, ctx)), ["Letter 1"]);
		const words = await box.search!({ query: "body", from: "s2@", unread: true, limit: 5 }, ctx);
		assert.deepEqual(subjects(words), ["Letter 2"]);
		await refused(box.search!({ limit: 5, after: "/me/contacts" }, ctx), "invalid", "goneThere");
		await refused(box.search!({ limit: 5, after: "/me/messages/id-1/x?/messages?" }, ctx), "invalid", "goneThere");

		const folders = await box.folders!({}, ctx);
		assert.deepEqual(
			folders.map(({ name, role }) => [name, role]),
			[
				["Inbox", "inbox"],
				["Drafts", "drafts"],
				["Sent Items", "sent"],
				["Clients", ""],
				["Clients/Acme", ""],
			],
		);
		const { ref } = words.rows[0]!;
		const { mail } = await box.fetchMail!({ ref }, ctx);
		assert.equal((await box.readMail!({ mail }, ctx)).text, "Body 2");
		await box.flag!({ refs: [ref], read: true, flagged: true }, ctx);
		assert.deepEqual(await box.moveMail!({ refs: [ref], folder: "clients/acme" }, ctx), [ref]);
		const moved = world.mails[1]!;
		assert.deepEqual([moved.folder, moved.isRead, moved.flagged], ["f-acme", true, true]);
		await refused(box.moveMail!({ refs: [ref], folder: "Nowhere" }, ctx), "invalid", "connectionFailed");
		await refused(box.fetchMail!({ ref: "m365:gone" }, ctx), "invalid", "goneThere");
	});
});

it("sends only once an Admin allows it and the person signed in for it, and saves drafts there", async () => {
	await holding(async (box, ctx) => {
		await box.setSettings!(SETTINGS, ctx);
		await signIn(box, ctx);
		const content = { to: ["bob@example.com"], bcc: ["eve@example.com"], subject: "Hi", text: "Hello" };
		const row = await box.makeDraft!({ content }, ctx);
		const send = () => box.send!({ draft: row.id, revision: row.revision, from: "ada@contoso.example" }, ctx);
		await box.saveDraft!({ draft: row.id, revision: row.revision }, ctx);
		assert.match(world.drafts[0]!, /^Bcc: eve@example.com$/im);
		await refused(send(), "invalid", "sendingOff");
		const from = { name: "Ada", address: "ada@contoso.example" };
		await box.setSettings!({ ...SETTINGS, from, sending: true }, ctx);
		await refused(send(), "invalid", "m365NoSend");

		world.answer = "wait";
		world.scope = "User.Read Mail.ReadWrite Mail.Send";
		await signIn(box, ctx);
		const asked = world.requests.filter(({ path }) => path.endsWith("devicecode")).at(-1);
		assert.match(new URLSearchParams(asked!.body).get("scope") ?? "", /Mail\.Send/);
		world.sendStatus = 403;
		const failed = await send();
		assert.equal(failed.state, "failed");
		assert.match(failed.detail, /HTTP 403 \(ErrorSendAsDenied\)$/);
		delete world.sendStatus;
		assert.equal((await send()).state, "sent");
		assert.equal(world.sent.length, 1);
		assert.match(world.sent[0]!, /^To: bob@example.com$/im);
	});
});

it("refuses settings Microsoft could not know", async () => {
	await holding(async (box, ctx) => {
		const inbound = SETTINGS.inbound!;
		const set = (settings: Partial<MailSettings>) => box.setSettings!({ ...SETTINGS, ...settings }, ctx);
		await refused(set({ inbound: { ...inbound, tenant: "a/b" } as MailSettings["inbound"] }), "invalid", "badTenant");
		await refused(set({ inbound: { ...inbound, client: "app" } as MailSettings["inbound"] }), "invalid", "badClient");
		await refused(set({ inbound: null }), "invalid", "m365Only");
	});
});

async function holding<T>(fn: (box: Box, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await t.client(owner, context);
	return client.root(
		async (ctx) => fn(await ctx.get(MailboxKind.contract, { workspace: pi, thing: mailbox }), ctx),
		context,
	);
}
