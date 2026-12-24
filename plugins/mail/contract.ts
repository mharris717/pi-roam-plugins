// The Mail plugin's contract. Data only: every facet imports it.
//
// - `MailboxKind` (`rcarmo.mail.mailbox`): inbound messages with a triage status and note, an outbox of drafts, and the
//   mail account they come from. Read sees what is kept here; Write triages, drafts, and searches and files mail in the
//   account; Approve sends; Edit, an Admin's, sets the accounts and turns sending on, which starts off. Approve and Edit
//   are for people only, so the server gives an agent no member that sends mail, whatever its role.
// - `MailPages` (`rcarmo.mail.pages`): where a message's HTML waits for the frame that shows it (`pages.ts`).
// - `SendApproval` (`rcarmo.mail.send`): the request that shows an agent's draft to a person in the transcript and the
//   Inbox. Its form sends through the mailbox's own `send`; answering it only closes the question.

import {
	admin,
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	Server,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AttemptId, type FlowName } from "@earendil-works/pi-roam/v1/auth";
import { messages } from "./messages.ts";
import { mailPlugin } from "./plugin.ts";

/** The largest message kept: 25 MiB, what most mail servers accept. */
export const MESSAGE_BYTES_MAX = 25 * 1024 * 1024;

/** The bytes one call carries of a file (a link's frame holds 1 MiB; base64 adds a third). */
export const PART_BYTES = 384 * 1024;

/** The longest text of a message a read answers. */
export const TEXT_MAX = 100_000;

/** The longest body of a draft. */
export const BODY_MAX = 50_000;

/** Where a message stands in triage. */
export const MAIL_STATUSES = ["new", "todo", "waiting", "done", "junk"] as const;
export const MailStatus = oneOf(...MAIL_STATUSES);
export type MailStatus = Static<typeof MailStatus>;

/** A message's id: the start of the SHA-256 of its bytes, so the same message imported twice is one. */
export const MailId = str({ pattern: "^[0-9a-f]{32}$" });
/** A draft's id. */
export const DraftId = str({ min: 1, max: 64 });

/** A message in a mail account: its folder and number (IMAP), or its lasting id (Microsoft 365). Opaque to callers. */
export const ServerRef = str({ min: 1, max: 2_000 });
/** A folder of a mail account: its id (IMAP: its path), or its path in words. */
export const FolderName = str({ min: 1, max: 1_000 });

/** A mailbox address and the name shown with it (`""`: none). */
export const MailAddress = obj({ name: str({ max: 200 }), address: str({ max: 320 }) });
export type MailAddress = Static<typeof MailAddress>;

/** A message in the list. */
export const MailRow = obj({
	id: MailId,
	source: oneOf("eml", "account"),
	/** The message in the mail account it came from, for `flag` and `move`; `""`: not known there. */
	ref: str(),
	from: MailAddress,
	subject: str(),
	snippet: str(),
	receivedAt: EpochMs,
	status: MailStatus,
	note: str(),
	attachments: int(),
});
export type MailRow = Static<typeof MailRow>;

/** An attachment of a message, named by its place in it. */
export const MailAttachment = obj({ index: int(), name: str(), mimeType: str(), size: int() });
export type MailAttachment = Static<typeof MailAttachment>;

/** A message as read: plain text (HTML mail is converted), never its markup; `html`: the original has some. */
export const MailDetail = obj({
	row: MailRow,
	to: arr(MailAddress),
	cc: arr(MailAddress),
	replyTo: arr(MailAddress),
	messageId: str(),
	text: str(),
	html: bool(),
	/** Whether `text` is only the start. */
	cut: bool(),
	size: int(),
	files: arr(MailAttachment),
});
export type MailDetail = Static<typeof MailDetail>;

/** A piece of a file: its bytes from the offset asked, and the file's whole size. */
export const FilePart = obj({ base64: str(), size: int() });

/**
 * Where an outbound message stands. Only `draft`, `failed` and `unknown` can be sent. `unknown`: the connection or the
 * server ended before a confirmation, so it may have been delivered.
 */
export const DraftState = oneOf("draft", "sending", "sent", "failed", "unknown", "rejected");
export type DraftState = Static<typeof DraftState>;

const Recipients = arr(str({ min: 3, max: 320 }), { max: 50 });

/** What a draft says. */
export const DraftContent = obj({
	to: arr(str({ min: 3, max: 320 }), { min: 1, max: 50 }),
	cc: opt(Recipients),
	bcc: opt(Recipients),
	subject: str({ max: 998 }),
	text: str({ max: BODY_MAX }),
	/** The message here it answers: sets the threading headers. */
	inReplyTo: opt(MailId),
});
export type DraftContent = Static<typeof DraftContent>;

/** An outbound message. */
export const DraftRow = obj({
	id: DraftId,
	/** Counts its edits: an approval names the one the person read. */
	revision: int(),
	state: DraftState,
	/** Who wrote it as it is now: the last to change it. */
	by: oneOf("agent", "person"),
	to: arr(str()),
	cc: arr(str()),
	bcc: arr(str()),
	subject: str(),
	text: str(),
	inReplyTo: union([MailId, nul()]),
	updatedAt: EpochMs,
	/** Why it was not sent, was rejected, or which recipients the server refused; `""`: nothing to say. */
	detail: str(),
});
export type DraftRow = Static<typeof DraftRow>;

/** How a connection is protected. */
export const Security = oneOf("tls", "starttls", "none");
export type Security = Static<typeof Security>;

const Port = int({ min: 1, max: 65_535 });
const HostName = str({ min: 1, max: 253 });
const UserName = str({ max: 320 });

/** The folder new mail is read from, checked every `minutes` (0: only when asked). */
const Reads = { folder: str({ min: 1, max: 500 }), minutes: int({ min: 0, max: 1_440 }) };

/** An IMAP account. */
export const ImapSettings = obj({
	kind: lit("imap"),
	host: HostName,
	port: Port,
	security: Security,
	user: UserName,
	...Reads,
});
export type ImapSettings = Static<typeof ImapSettings>;

/** A Microsoft 365 account, read through Microsoft Graph: the app registration and the tenant a person signs in with. */
export const M365Settings = obj({
	kind: lit("m365"),
	tenant: str({ min: 1, max: 100 }),
	client: str({ min: 1, max: 100 }),
	...Reads,
});
export type M365Settings = Static<typeof M365Settings>;

/** Where mail comes from. */
export const InboundSettings = union([ImapSettings, M365Settings]);
export type InboundSettings = Static<typeof InboundSettings>;

/** How approved mail leaves; `m365`: through the Microsoft 365 account mail comes from. */
export const OutboundSettings = union([
	obj({ kind: lit("smtp"), host: HostName, port: Port, security: Security, user: UserName }),
	obj({ kind: lit("api"), url: str({ min: 1, max: 2_000 }) }),
	obj({ kind: lit("m365") }),
]);
export type OutboundSettings = Static<typeof OutboundSettings>;

/** A mailbox's accounts: never a password or a key. */
export const MailSettings = obj({
	from: MailAddress,
	inbound: union([InboundSettings, nul()]),
	outbound: union([OutboundSettings, nul()]),
	/** Whether mail may leave at all, once a person approved it. Only an Admin (Edit) turns it on. */
	sending: bool(),
});
export type MailSettings = Static<typeof MailSettings>;

/**
 * The settings as an editor sees them: whether each account's secret is kept, never the secret; for a Microsoft 365
 * account, who is signed in (`""`: nobody) and whether they let Pi send as them (`maySend`).
 */
export const SettingsView = obj({
	settings: MailSettings,
	inboundSecret: bool(),
	outboundSecret: bool(),
	account: str(),
	maySend: bool(),
});
export type SettingsView = Static<typeof SettingsView>;

/** What everyone who reads a mailbox sees of it. `revision` rises with every change: a reader asks its lists again. */
export const Overview = obj({
	revision: int(),
	counts: obj({ new: int(), todo: int(), waiting: int(), done: int(), junk: int() }),
	/** Outbound messages a person has yet to approve. */
	waitingDrafts: int(),
	from: MailAddress,
	/** Whether a mail account is set up to read from. */
	inbound: bool(),
	/** Whether an outgoing account is set up, and whether an Admin lets approved mail leave through it. */
	outbound: bool(),
	sending: bool(),
	/** When mail was last fetched (0: never), and why the last try failed (`""`: it worked). */
	checkedAt: EpochMs,
	checkError: str(),
	/** Whether the account kept refusing the sign-in: it is checked only when asked, until a check works or that is set anew. */
	paused: bool(),
});
export type Overview = Static<typeof Overview>;

/** A day, as `2026-12-23`. */
function Day() {
	return str({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
}

/** Which account a secret or a test is for. */
export const AccountName = oneOf("inbound", "outbound");

/** What a search of a mail account's folder can ask for; every condition given must hold. */
export const SEARCH_FIELDS = {
	/** The folder; omitted: the one new mail is read from. */
	folder: opt(FolderName),
	/** Words anywhere in the message, each of them. */
	query: opt(str({ max: 200 })),
	from: opt(str({ max: 200 })),
	to: opt(str({ max: 200 })),
	subject: opt(str({ max: 200 })),
	/** Received on or after, and before, these days (UTC). */
	since: opt(Day()),
	before: opt(Day()),
	unread: opt(bool()),
	flagged: opt(bool()),
	/** Where the page before ended (its `next`). */
	after: opt(str({ max: 4_000 })),
};
export const ServerSearch = obj({ ...SEARCH_FIELDS, limit: int({ min: 1, max: 50 }) });
export type ServerSearch = Static<typeof ServerSearch>;

/** A message as a search of a mail account lists it. */
export const ServerRow = obj({
	ref: ServerRef,
	from: MailAddress,
	subject: str(),
	receivedAt: EpochMs,
	unread: bool(),
	flagged: bool(),
	/** The message here it was fetched as; `null`: not fetched. */
	mail: union([MailId, nul()]),
});
export type ServerRow = Static<typeof ServerRow>;

/** A page of a search, the newest first; `next` asks for the one after it (`""`: none). */
export const ServerPage = obj({ rows: arr(ServerRow), next: str() });

/** A folder of a mail account, and what it is for (`""`: nothing special). */
export const ServerFolder = obj({
	id: FolderName,
	name: str(),
	role: oneOf("inbox", "drafts", "sent", "archive", "junk", "trash", ""),
});
export type ServerFolder = Static<typeof ServerFolder>;

/** A mailbox's one view (`rcarmo.mail.mailbox`). */
export const MailboxView = mailPlugin.view("mailbox");

/** A mailbox. */
export const MailboxKind = mailPlugin.thing("mailbox", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: { overview: Overview, accounts: SettingsView },
	methods: {
		/** Messages the newest first, after `after` (the last row of the page before). */
		list: method(
			obj({
				status: opt(MailStatus),
				query: opt(str({ max: 200 })),
				after: opt(MailId),
				limit: int({ min: 1, max: 50 }),
			}),
			obj({ rows: arr(MailRow), more: bool() }),
		),
		readMail: method(obj({ mail: MailId }), MailDetail),
		/** A piece of attachment `index`, or of the whole original message without one. */
		readFile: method(obj({ mail: MailId, index: opt(int({ min: 0 })), offset: int({ min: 0 }) }), FilePart),
		/** Outbound messages the last changed first, after `after`. */
		drafts: method(
			obj({ after: opt(DraftId), limit: int({ min: 1, max: 50 }) }),
			obj({ rows: arr(DraftRow), more: bool() }),
		),
		readDraft: method(obj({ draft: DraftId }), union([DraftRow, nul()])),

		/** One piece of an `.eml` upload, in order; the last answers the message. `known`: it was here already. */
		importPart: method(
			obj({ upload: str({ min: 1, max: 64 }), base64: str({ max: PART_BYTES * 2 }), last: bool() }),
			union([obj({ mail: MailId, known: bool() }), nul()]),
		),
		setStatus: method(obj({ mails: arr(MailId, { min: 1, max: 100 }), status: MailStatus })),
		setNote: method(obj({ mail: MailId, note: str({ max: 2_000 }) })),
		/** The mail account's folders. */
		folders: method(obj({}), arr(ServerFolder)),
		/** Searches the mail account itself, changing nothing there. */
		search: method(ServerSearch, ServerPage),
		/** Copies a message of the mail account here; `known`: it was here already. */
		fetchMail: method(obj({ ref: ServerRef }), obj({ mail: MailId, known: bool() })),
		/** Marks messages in the mail account as read or not, and with or without its flag. */
		flag: method(obj({ refs: arr(ServerRef, { min: 1, max: 50 }), read: opt(bool()), flagged: opt(bool()) })),
		/** Moves messages to another folder of the account; answers each one's ref there (`""`: the server told none). */
		moveMail: method(obj({ refs: arr(ServerRef, { min: 1, max: 50 }), folder: FolderName }), arr(str())),
		/** Puts a copy of a draft in the account's own Drafts folder, for a person to finish in their mail program. */
		saveDraft: method(obj({ draft: DraftId, revision: int() })),
		/** Removes the copy kept here; the mail server's stays. */
		removeMail: method(obj({ mail: MailId })),
		/** Fetches new mail now; answers how many messages came, and how many could not be kept. */
		checkMail: method(obj({}), obj({ added: int(), skipped: int() })),
		makeDraft: method(obj({ content: DraftContent }), DraftRow),
		/** Replaces a draft's content; refused when it is no longer at `revision`. */
		changeDraft: method(obj({ draft: DraftId, revision: int(), content: DraftContent }), DraftRow),
		removeDraft: method(obj({ draft: DraftId })),

		/** Sends the draft exactly as the person read it: at `revision`, from `from`. Refused when either changed. */
		send: method(obj({ draft: DraftId, revision: int(), from: str() }), DraftRow),
		reject: method(obj({ draft: DraftId, revision: int(), why: str({ max: 500 }) })),

		setSettings: method(MailSettings),
		/** Keeps account `account`'s password or key in Pi's vault (`""`: forgets it). */
		setSecret: method(obj({ account: AccountName, secret: str({ max: 4_000 }) })),
		/** Starts the caller's sign-in to the Microsoft 365 account; `signIn` keeps it once it finished. */
		startSignIn: method(obj({ method: str({ min: 1, max: 100 }) }), AttemptId),
		signIn: method(obj({ attempt: AttemptId })),
		signOut: method(obj({})),
		/** Signs in with the saved settings, reading and sending nothing (an HTTP API has no such check: refused). */
		testAccount: method(obj({ account: AccountName })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["overview", "list", "readMail", "readFile", "drafts", "readDraft"],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			gives: [
				"read",
				"importPart",
				"setStatus",
				"setNote",
				"removeMail",
				"checkMail",
				"folders",
				"search",
				"fetchMail",
				"flag",
				"moveMail",
				"saveDraft",
				"makeDraft",
				"changeDraft",
				"removeDraft",
			],
			atLeast: participant,
		},
		approve: {
			label: messages.message("tickApprove"),
			for: "people",
			gives: ["write", "send", "reject"],
			atLeast: editor,
		},
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "accounts", "setSettings", "setSecret", "startSignIn", "signIn", "signOut", "testAccount"],
			atLeast: admin,
		},
	},
});

/** A mailbox's id. */
export type MailboxId = IdOf<typeof MailboxKind>;
export const MailboxId = str<MailboxId>();

/**
 * Look at this draft: raised by the agents' `ask_send`; the form reads the draft itself from the mailbox, and says so
 * when it is no longer at the `revision` asked about.
 */
export const SendApproval = mailPlugin.request("send", {
	version: 1,
	input: obj({
		mailbox: MailboxId,
		draft: DraftId,
		revision: int(),
		to: str({ max: 400 }),
		subject: str({ max: 998 }),
	}),
	answer: obj({ sent: bool() }),
	answeredBy: { atLeast: editor },
	raisedBy: "agents",
	workerRaise: true,
	title: messages.message("requestTitle"),
	describe: ({ to, subject }) => `${subject === "" ? "(no subject)" : subject} → ${to}`,
	waiting: "Waiting for a person to approve the email",
});

/** The longest HTML a frame shows, with its pictures, in characters. */
export const PAGE_CHARS = 12 * 1024 * 1024;

/** Where a message's HTML waits for the frame that shows it. For any signed-in person: they bring the HTML themselves. */
export const MailPages = mailPlugin.remote("pages", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Takes one piece of a page's HTML, in order; the last answers the address to frame, good for a minute. */
		put: method(
			obj({ page: str({ min: 1, max: 64 }), html: str({ max: 300_000 }), last: bool() }),
			union([str(), nul()]),
		),
	},
});

/** The Microsoft 365 sign-in's name among Auth's flows. */
export const M365_FLOW = mailPlugin.id("m365") as string as FlowName;

/** What an `.eml` file is, for the file pane and downloads. */
export const EML_TYPE = { extension: "eml", type: "message/rfc822" } as const;
