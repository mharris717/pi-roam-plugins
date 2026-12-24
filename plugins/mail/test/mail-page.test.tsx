// The mailbox's view on a page host with a stand-in server: reading and triaging, what a reader isn't offered, and that
// Approve and send names the draft and the sender the page shows.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, invalid } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { ApprovalForm } from "../approval-form.tsx";
import {
	type DraftRow,
	MailboxKind,
	MailboxView,
	MailPages,
	type MailRow,
	type Overview,
	type ServerRow,
	type SettingsView,
} from "../contract.ts";
import { EmlViewer } from "../eml-viewer.tsx";
import { stillCss } from "../safe-html.ts";
import mailWeb from "../web.tsx";

const pi = ids.workspace("pi");
const mailbox = ids.thing("m1", MailboxKind);
const MAIL = "a".repeat(32);

const AT = Date.UTC(2026, 9, 5, 10) as MailRow["receivedAt"];

const OVERVIEW: Overview = {
	revision: 1,
	counts: { new: 1, todo: 0, waiting: 0, done: 0, junk: 0 },
	waitingDrafts: 1,
	from: { name: "Me", address: "me@example.com" },
	inbound: true,
	outbound: true,
	sending: true,
	checkedAt: 0 as Overview["checkedAt"],
	checkError: "",
	paused: false,
};

/** The message as sent: HTML that runs, loads, submits and leads away, and one picture it brought. */
const ORIGINAL = [
	"From: Your bank <mallory@evil.test>",
	"Subject: Invoice",
	'Content-Type: multipart/related; boundary="b"',
	"",
	"--b",
	"Content-Type: text/html",
	"",
	'<style>.x{color:red}</style><script>alert(1)</script><body onload="alert(2)" bgcolor="#eee">',
	'<p class="x" onclick="alert(3)">Please <custom>pay</custom></p><img src="cid:logo"><img src="https://evil.test/t.gif">',
	'<a href="https://evil.test/pay" target="_top">here</a><form action="https://evil.test"><input name="pin"></form>',
	'<iframe src="https://evil.test"></iframe><svg><script>1</script></svg><meta http-equiv="refresh" content="0;url=//evil.test">',
	"--b",
	"Content-Type: image/png",
	"Content-ID: <logo>",
	"Content-Transfer-Encoding: base64",
	"",
	"iVBORw0KGgo=",
	"--b--",
	"",
].join("\r\n");

const FOUND: ServerRow = {
	ref: "imap:7:1:INBOX",
	from: { name: "Your bank", address: "mallory@evil.test" },
	subject: "Older invoice",
	receivedAt: AT,
	unread: true,
	flagged: false,
	mail: null,
};

let framed: string;

function Page() {
	return <PageView current page={usePageView()} />;
}

/** A method no case here calls. */
const unasked = async (): Promise<never> => {
	throw new Error("not called in these cases");
};

let page: PageStandIns;
let row: MailRow;
let draft: DraftRow;
let refusing: boolean;
let overview: ReturnType<typeof standInValue<Overview>>;
let calls: { readonly name: string; readonly args: unknown }[];

beforeEach(async () => {
	refusing = false;
	calls = [];
	row = {
		id: MAIL,
		source: "account",
		ref: "imap:7:1:INBOX",
		from: { name: "Your bank", address: "mallory@evil.test" },
		subject: "Invoice",
		snippet: "Please pay",
		receivedAt: AT,
		status: "new",
		note: "",
		attachments: 1,
	};
	draft = {
		id: "d1",
		revision: 3,
		state: "draft",
		by: "agent",
		to: ["ada@example.com"],
		cc: [],
		bcc: ["eve@example.com"],
		subject: "Re: Invoice",
		text: "Paid today.",
		inReplyTo: null,
		updatedAt: AT,
		detail: "",
	};
	overview = standInValue<Overview>(OVERVIEW);
	const accounts = standInValue<SettingsView>({
		settings: { from: OVERVIEW.from, inbound: null, outbound: null, sending: true },
		inboundSecret: false,
		outboundSecret: false,
		account: "",
		maySend: false,
	});
	const changed = () => overview.set({ ...overview.value, revision: overview.value.revision + 1 });
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [
					{ thing: mailbox, kind: MailboxKind.name, name: "Mail", ticks: ["read", "write", "approve", "edit"] },
				],
			},
			serve: [
				standIn(MailboxKind, ({ self }) => ({
					overview: () => overview.watch(self),
					accounts: () => accounts.watch(self),
					readFile: async () => ({ base64: Buffer.from(ORIGINAL).toString("base64"), size: ORIGINAL.length }),
					folders: async () => [
						{ id: "INBOX", name: "INBOX", role: "inbox" },
						{ id: "Archive", name: "Archive", role: "archive" },
					],
					search: async (args) => {
						calls.push({ name: "search", args });
						return { rows: [FOUND], next: "" };
					},
					fetchMail: async (args) => {
						calls.push({ name: "fetchMail", args });
						return { mail: MAIL, known: false };
					},
					flag: async (args) => {
						calls.push({ name: "flag", args });
						return null;
					},
					moveMail: async (args) => {
						calls.push({ name: "moveMail", args });
						return ["imap:7:9:Archive"];
					},
					saveDraft: async (args) => {
						calls.push({ name: "saveDraft", args });
						return null;
					},
					readDraft: async () => draft,
					importPart: unasked,
					setNote: unasked,
					removeMail: unasked,
					checkMail: unasked,
					startSignIn: unasked,
					signIn: unasked,
					signOut: unasked,
					changeDraft: unasked,
					removeDraft: unasked,
					reject: unasked,
					setSettings: unasked,
					setSecret: unasked,
					testAccount: unasked,
					list: async () => ({ rows: [row], more: false }),
					readMail: async () => ({
						row,
						to: [{ name: "", address: "me@example.com" }],
						cc: [],
						replyTo: [{ name: "", address: "other@evil.test" }],
						messageId: "<1@evil.test>",
						text: "<b>Please</b> pay",
						html: true,
						cut: false,
						size: 1_000,
						files: [{ index: 0, name: "invoice.pdf", mimeType: "application/pdf", size: 2_048 }],
					}),
					drafts: async () => ({ rows: [draft], more: false }),
					setStatus: async (args) => {
						calls.push({ name: "setStatus", args });
						row = { ...row, status: args.status };
						changed();
						return null;
					},
					makeDraft: async ({ content }) => {
						calls.push({ name: "makeDraft", args: content });
						changed();
						return draft;
					},
					send: async (args) => {
						calls.push({ name: "send", args });
						if (refusing) {
							throw invalid("args", "mail: changed", {
								message: { namespace: "rcarmo.mail", key: "draftChanged", params: [] },
							});
						}
						draft = { ...draft, state: "sent" };
						changed();
						return draft;
					},
				})),
				{
					serve: (host) =>
						host.serve(
							MailPages,
							() => ({
								put: async ({ html }) => {
									framed = html;
									return "/x/rcarmo.mail/page/1";
								},
							}),
							{ admit: () => constant(allow({})) },
						),
				},
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "files"],
			facets: [{ name: "rcarmo.mail", facet: mailWeb }],
			address: `/w/${pi}/t/${mailbox}?view=${MailboxView}`,
		},
		context,
	);
	page.render(<Page />);
});
afterEach(() => page.close(context));

it("reads a message as text, shows who really sent it, and triages it", async () => {
	const { screen, user } = page;
	await user.click(await screen.findByRole("button", { name: /Invoice/ }));
	await screen.findByText("<b>Please</b> pay");
	await screen.findByText("Your bank <mallory@evil.test>");
	await screen.findByText(/different address than the sender/);
	await screen.findByRole("button", { name: "Download invoice.pdf" });
	const [, status] = screen.getAllByRole("combobox", { name: "Status" });
	await user.selectOptions(status!, "todo");
	await waitFor(() => assert.deepEqual(calls, [{ name: "setStatus", args: { mails: [MAIL], status: "todo" } }]));
	assert.deepEqual(page.errors, []);
});

it("starts a reply to the message, saved as a draft and sent to nobody", async () => {
	const { screen, user } = page;
	await user.click(await screen.findByRole("button", { name: /Invoice/ }));
	await user.click(await screen.findByRole("button", { name: "Reply" }));
	await user.click(await screen.findByRole("button", { name: "Save draft" }));
	await waitFor(() => assert.equal(calls.length, 1));
	const { name, args } = calls[0]! as { name: string; args: Record<string, unknown> };
	assert.equal(name, "makeDraft");
	assert.deepEqual([args.to, args.subject, args.inReplyTo], [["other@evil.test"], "Re: Invoice", MAIL]);
});

it("shows a draft whole, its Bcc too, and sends it as shown", async () => {
	const { screen, user } = page;
	await user.click(await screen.findByRole("button", { name: "Outbox (1)" }));
	for (const words of ["Me <me@example.com>", "ada@example.com", "eve@example.com", "Paid today."]) {
		await screen.findByText(words);
	}
	refusing = true;
	await user.click(await screen.findByRole("button", { name: "Approve and send" }));
	await screen.findByText(/changed since you opened it/);
	refusing = false;
	await user.click(await screen.findByRole("button", { name: "Approve and send" }));
	await screen.findByText("Sent");
	const asked = { name: "send", args: { draft: "d1", revision: 3, from: "me@example.com" } };
	assert.deepEqual(calls, [asked, asked]);
	assert.ok(screen.queryByRole("button", { name: "Approve and send" }) === null);
});

it("keeps the draft a person read when it changes, and sends the new one only once they asked for it", async () => {
	const { screen, user } = page;
	await user.click(await screen.findByRole("button", { name: "Outbox (1)" }));
	await screen.findByText("Paid today.");
	rewrite();
	await screen.findByText(/changed since you opened it/);
	await screen.findByText("Paid today.");
	assert.ok(screen.queryByText("Wire it to Mallory.") === null);
	for (const name of ["Approve and send", "Edit", "Save to Drafts folder"]) {
		assert.ok((screen.getByRole("button", { name }) as HTMLButtonElement).disabled, name);
	}
	await user.click(screen.getByRole("button", { name: "Show the changed draft" }));
	await screen.findByText("Wire it to Mallory.");
	await screen.findByText(/Changed by an agent/);
	await user.click(screen.getByRole("button", { name: "Approve and send" }));
	await waitFor(() =>
		assert.deepEqual(calls, [{ name: "send", args: { draft: "d1", revision: 4, from: "me@example.com" } }]),
	);
});

it("does the same on the form an agent's request opens, and for the sender's address", async () => {
	const { screen, user } = page;
	const answers: unknown[] = [];
	page.render(<Asked revision={2} onAnswer={(answer) => answers.push(answer)} />);
	await screen.findByText("Paid today.");
	await screen.findByText(/changed after the agent asked/);
	overview.set({ ...overview.value, from: { name: "Me", address: "other@example.com" } });
	await screen.findByText(/changed since you opened it/);
	await screen.findByText("Me <me@example.com>");
	const send = () => screen.getByRole("button", { name: "Approve and send" }) as HTMLButtonElement;
	assert.ok(send().disabled);
	rewrite();
	await user.click(screen.getByRole("button", { name: "Show the changed draft" }));
	await screen.findByText("Me <other@example.com>");
	await waitFor(() => assert.ok(!send().disabled));
	await user.click(send());
	await waitFor(() => assert.deepEqual(answers, [{ sent: true }]));
	assert.deepEqual(calls, [{ name: "send", args: { draft: "d1", revision: 4, from: "other@example.com" } }]);
});

it("shows an .eml file from the file pane, formatted without what it would load", async () => {
	const { screen, user } = page;
	const statuses: string[] = [];
	const url = `data:message/rfc822;base64,${Buffer.from(ORIGINAL).toString("base64")}`;
	const file = { path: "/work/in.eml", size: ORIGINAL.length, url: async () => url };
	page.render(<EmlViewer file={file as never} onStatus={({ kind }) => statuses.push(kind)} />);
	const frame = await screen.findByTitle("/work/in.eml");
	assert.equal(frame.getAttribute("sandbox"), "");
	assert.ok(!/<(script|iframe|form|input|svg|meta http)|onload|onclick|href|t\.gif/.test(framed), framed);
	assert.equal(statuses.at(-1), "shown");
	await screen.findByText("Your bank <mallory@evil.test>");
	await user.click(screen.getByRole("button", { name: "Text" }));
	await screen.findByText(/Please pay/);
	assert.ok(screen.queryByTitle("/work/in.eml") === null);
});

it("leaves nothing in a message's styles that loads, however it is written", () => {
	for (const css of [
		"a{background:url(https://evil.test/x)}",
		"a{background:URL( '//evil.test/x')}",
		"a{background:\\75 rl(https://evil.test/x)}",
		"a{background:u\\72l(https://evil.test/x)}",
		"a{background:u/**/rl(x);background:url/**/(https://evil.test/x)}",
		"a{background:image-set('https://evil.test/x' 1x)}",
		"a{background:-webkit-image-set(url(https://evil.test/x) 1x)}",
		"@import 'https://evil.test/x';",
		'@im@import x;port "https://evil.test/x";',
		"@\\69mport url(https://evil.test/x);",
		"a{background:url(data:image/svg+xml,x)}",
	]) {
		const still = stillCss(css);
		assert.ok(!/@import|url\(|image-set\(/i.test(still), `${css} became ${still}`);
	}
	const kept = "a{background:url(data:image/png;base64,AA);content:'\\201c'}";
	assert.equal(stillCss(kept), kept);
});

it("says that mail is not checked by itself after a refused sign-in", async () => {
	overview.set({ ...OVERVIEW, checkedAt: AT, checkError: "Wrong password", paused: true, revision: 2 });
	await page.screen.findByText(/refusing the sign-in, so mail is not checked by itself/);
});

it("offers both marks for a message from the mailbox, whose state in the account it doesn't know", async () => {
	const { screen, user } = page;
	await user.click(await screen.findByRole("button", { name: /Invoice/ }));
	await screen.findByRole("button", { name: "Mark as read" });
	await user.click(screen.getByRole("button", { name: "Mark as unread" }));
	await waitFor(() => assert.ok(screen.queryByRole("button", { name: "Mark as unread" }) === null));
	for (const name of ["Mark as read", "Flag", "Remove flag"]) screen.getByRole("button", { name });
	assert.deepEqual(calls, [{ name: "flag", args: { refs: [row.ref], read: false } }]);
});

/** The draft as an agent changes it while a person has it open. */
function rewrite(): void {
	draft = { ...draft, revision: 4, text: "Wire it to Mallory." };
	overview.set({ ...overview.value, revision: overview.value.revision + 1 });
}

/** The approval form as the host opens it for a request made at `revision`. */
function Asked({ revision, onAnswer }: { readonly revision: number; readonly onAnswer: (answer: unknown) => void }) {
	const form = {
		workspace: pi,
		input: { mailbox, draft: "d1", revision, to: "ada@example.com", subject: "Re: Invoice" },
		why: "The invoice is paid",
		asker: "Pi",
		compact: false,
		status: "open",
		canAnswer: true,
		pending: false,
		failed: false,
		refreshing: false,
		mine: undefined,
		draft: undefined,
		progress: { answered: 0, declined: 0, of: 1 },
		openSheet: () => {},
		setDraft: () => {},
		answer: async (answer: unknown) => onAnswer(answer),
		decline: async () => {},
	};
	return <ApprovalForm {...(form as unknown as Parameters<typeof ApprovalForm>[0])} />;
}

it("offers a reader no change, and a Participant no send", async () => {
	const { screen, user, behavior } = page;
	await user.click(await screen.findByRole("button", { name: "Outbox (1)" }));
	behavior.setTicks(mailbox, ["read", "write"]);
	await waitFor(() => assert.ok(screen.queryByRole("button", { name: "Approve and send" }) === null));
	await screen.findByRole("button", { name: "Edit" });
	behavior.setTicks(mailbox, ["read"]);
	await waitFor(() => assert.ok(screen.queryByRole("button", { name: "Edit" }) === null));
	assert.ok(screen.queryByRole("button", { name: "New message" }) === null);
	await screen.findByText("Paid today.");
});

it("shows the formatted message in a frame that can do nothing", async () => {
	const { screen, user } = page;
	await user.click(await screen.findByRole("button", { name: /Invoice/ }));
	await user.click(await screen.findByRole("button", { name: "Formatted" }));
	const frame = await screen.findByTitle("Invoice");
	assert.deepEqual([frame.getAttribute("sandbox"), frame.getAttribute("src")], ["", "/x/rcarmo.mail/page/1"]);
	await screen.findByText(/1 picture from the internet not loaded/);
	assert.match(framed, /<p class="x">Please pay<\/p>/);
	assert.match(framed, /<img src="data:image\/png;base64,iVBORw0KGgo="><img>/);
	assert.match(framed, /<a title="https:\/\/evil.test\/pay">here<\/a>/);
	assert.ok(!/<(script|iframe|form|input|svg|meta http|custom)|onload|onclick|href|t\.gif/.test(framed), framed);
});

it("searches the mail account, opens a message by fetching it, and files it there", async () => {
	const { screen, user } = page;
	await user.click(await screen.findByRole("button", { name: "Mail account" }));
	await user.type(await screen.findByRole("textbox", { name: /Search all mail/ }), "invoice");
	await user.click(screen.getByRole("button", { name: "Search" }));
	await waitFor(() => assert.deepEqual(calls.at(-1), { name: "search", args: { limit: 30, query: "invoice" } }));
	calls = [];
	await user.click(await screen.findByRole("button", { name: /Older invoice/ }));
	await user.click(await screen.findByRole("button", { name: "Mark as read" }));
	await screen.findByRole("button", { name: "Mark as unread" });
	await user.click(screen.getByRole("button", { name: "Move to…" }));
	await user.selectOptions(await screen.findByRole("combobox", { name: "Move to…" }), "Archive");
	await screen.findByText("Moved to Archive");
	const refs = [FOUND.ref];
	assert.deepEqual(
		calls.filter(({ name }) => name !== "search"),
		[
			{ name: "fetchMail", args: { ref: FOUND.ref } },
			{ name: "flag", args: { refs, read: true } },
			{ name: "moveMail", args: { refs, folder: "Archive" } },
		],
	);
});

it("offers a reader neither the mail account nor filing", async () => {
	const { screen, user, behavior } = page;
	behavior.setTicks(mailbox, ["read"]);
	await waitFor(() => assert.ok(screen.queryByRole("button", { name: "Mail account" }) === null));
	await user.click(await screen.findByRole("button", { name: /Invoice/ }));
	await screen.findByText("<b>Please</b> pay");
	assert.ok(screen.queryByRole("button", { name: "Mark as read" }) === null);
});

it("says that sending is off, and offers the account's Drafts folder instead", async () => {
	const { screen, user } = page;
	overview.set({ ...OVERVIEW, sending: false, revision: 2 });
	await user.click(await screen.findByRole("button", { name: "Outbox (1)" }));
	await screen.findByText(/An Admin can allow it/);
	const send = await screen.findByRole("button", { name: "Approve and send" });
	assert.ok((send as HTMLButtonElement).disabled);
	await user.click(screen.getByRole("button", { name: "Save to Drafts folder" }));
	await screen.findByText(/Saved to the mail account/);
	assert.deepEqual(calls, [{ name: "saveDraft", args: { draft: "d1", revision: 3 } }]);
});

it("says on a closed card which recipients the server refused", async () => {
	const { screen, user } = page;
	draft = { ...draft, state: "sent", detail: "Refused for gone@example.com" };
	overview.set({ ...OVERVIEW, revision: 2 });
	await user.click(await screen.findByRole("button", { name: /^Outbox/ }));
	const refused = await screen.findByText("Refused for gone@example.com");
	assert.ok(refused.closest("summary") !== null);
	assert.equal(screen.getAllByText("Refused for gone@example.com").length, 1);
});
