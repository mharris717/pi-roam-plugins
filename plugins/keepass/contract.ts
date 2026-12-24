// Shared contract for `rcarmo.keepass`: the vault kind, what its lookups answer, and who may ask for each.
// Entries come without a single stored value but the user name, address and tags: notes and custom fields are named
// only, because a `.kdbx` file often leaves a TOTP seed or a token there unprotected. Values come from `secret`, one
// field a call. What a write generates is never answered either: `secret` reads it.

import {
	admin,
	arr,
	bool,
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
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { keepassPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** Most entries one search answers. */
export const SEARCH_LIMIT = 100;

/** An entry as the caller names it: its UUID or its full path. */
export const EntryTarget = str({ min: 1, max: 1024 });

/** A full path on This device. */
const FilePath = str({ min: 1, max: 4096 });

/**
 * How Pi's server reaches a vault, chosen when it is made and kept: a keepass-mcp server at `url` (`webUrl`: its own web
 * page, for a link), or `command` started on This device for each call, on the file `vault` with its `keyFile`.
 */
export const VaultSource = union([
	obj({ kind: lit("http"), url: str({ min: 1, max: 2048 }), webUrl: opt(str({ min: 1, max: 2048 })) }),
	obj({ kind: lit("process"), command: str({ min: 1, max: 4096 }), vault: FilePath, keyFile: opt(FilePath) }),
]);
export type VaultSource = Static<typeof VaultSource>;

/** A vault's source, and whether a master password is saved for it (never the password). */
export const VaultConnection = obj({ source: union([VaultSource, nul()]), connected: bool() });
export type VaultConnection = Static<typeof VaultConnection>;

/** The open vault at a glance. */
export const VaultOverview = obj({
	name: str(),
	version: str(),
	entries: int({ min: 0 }),
	codes: int({ min: 0 }),
	expired: int({ min: 0 }),
	readOnly: bool(),
	/** The top folders and how many entries are below each, the conventional ones first. */
	folders: arr(obj({ name: str(), entries: int({ min: 0 }) })),
});
export type VaultOverview = Static<typeof VaultOverview>;

/** keepass-mcp's conventional top folders, in the order they show. */
export const FOLDERS = ["logins", "tokens", "agents", "infra", "keys", "notes"] as const;

/** Whether the server answers its health check, asked without the password (`local`: started for each call, none). */
export const VaultHealth = oneOf("answering", "down", "local");
export type VaultHealth = Static<typeof VaultHealth>;

/** An entry in a list. `expiresAt` is `""` for one that never expires. */
export const EntrySummary = obj({
	uuid: str(),
	path: str(),
	title: str(),
	kind: str(),
	username: str(),
	url: str(),
	tags: arr(str()),
	hasPassword: bool(),
	hasCode: bool(),
	hasNotes: bool(),
	expiresAt: str(),
	expired: bool(),
});
export type EntrySummary = Static<typeof EntrySummary>;

/** One entry: its summary, and the names of its attachments and of the custom fields `secret` answers the caller. */
export const EntryDetail = obj({
	entry: EntrySummary,
	fields: arr(str()),
	/** Whether `rotate` may replace its password: not where a key would stay locked with the one before. */
	rotatable: bool(),
	attachments: arr(str()),
	modifiedAt: str(),
});
export type EntryDetail = Static<typeof EntryDetail>;

/** A live TOTP code and how long it stays valid. */
export const OneTimeCode = obj({
	code: str(),
	period: int({ min: 1 }),
	remainingSeconds: int({ min: 0 }),
	issuer: str(),
	account: str(),
});
export type OneTimeCode = Static<typeof OneTimeCode>;

/** What is public about a stored SSH or TLS key (`""`: not known; `certificate` `null`: none). */
export const KeyDetails = obj({
	path: str(),
	algorithm: str(),
	fingerprint: str(),
	publicKey: str(),
	comment: str(),
	hasPrivateKey: bool(),
	encrypted: bool(),
	certificate: union([
		obj({
			subject: str(),
			issuer: str(),
			dnsNames: arr(str()),
			notBefore: str(),
			notAfter: str(),
			expired: bool(),
		}),
		nul(),
	]),
});
export type KeyDetails = Static<typeof KeyDetails>;

export const SearchArgs = obj({
	query: str({ max: 500 }),
	/** Only entries at or below this path. */
	path: opt(str({ max: 1024 })),
	/** Only entries with (or without) a TOTP code. */
	hasCode: opt(bool()),
});
export type SearchArgs = Static<typeof SearchArgs>;

/** `more`: the search matched more than `SEARCH_LIMIT`. */
export const SearchResult = obj({ entries: arr(EntrySummary), more: bool() });
export type SearchResult = Static<typeof SearchResult>;

export const RevealArgs = obj({ target: EntryTarget, field: str({ min: 1, max: 256 }) });
export const Revealed = obj({ field: str(), value: str() });

/** What `audit` finds wrong with an entry. */
export const AuditIssue = oneOf("reused", "weak", "expired", "expiring", "overdue", "unprotected");
export type AuditIssue = Static<typeof AuditIssue>;

/** The entries that need attention, at most `SEARCH_LIMIT`, of all `checked`. */
export const Audit = obj({
	checked: int({ min: 0 }),
	entries: arr(obj({ uuid: str(), path: str(), issues: arr(AuditIssue) })),
	more: bool(),
});
export type Audit = Static<typeof Audit>;

/** What a new secret is made of: `length` characters of a password, `words` of a passphrase, or a 256-bit token. */
export const Generator = obj({
	kind: oneOf("password", "passphrase", "token"),
	length: opt(int({ min: 8, max: 512 })),
	words: opt(int({ min: 4, max: 24 })),
});
export type Generator = Static<typeof Generator>;

const NewPath = str({ min: 1, max: 1024 });

/** What `create` takes, also for the agents' tool. */
export const CREATE_ARGS = {
	path: NewPath,
	kind: oneOf("login", "service_token", "api_key", "database"),
	username: opt(str({ max: 1024 })),
	url: opt(str({ max: 2048 })),
	tags: opt(arr(str({ min: 1, max: 100 }), { max: 50 })),
	/** When the credential expires, `YYYY-MM-DD` or RFC 3339. */
	expiresAt: opt(str({ max: 40 })),
	/** How often to replace it, for `audit` to say when that is due. */
	rotationDays: opt(int({ min: 1, max: 3650 })),
	/** What a token may do, such as "repo, read:org". */
	scopes: opt(str({ max: 1024 })),
	generator: Generator,
};

/** A new entry with a generated secret; refused where one exists. */
export const CreateArgs = obj(CREATE_ARGS);
export type CreateArgs = Static<typeof CreateArgs>;

/** What `rotate` takes, also for the agents' tool. */
export const ROTATE_ARGS = {
	target: EntryTarget,
	generator: Generator,
	note: opt(str({ max: 1000 })),
};

/** A generated replacement for an entry's password; the one before stays in the entry's KeePass history. */
export const RotateArgs = obj(ROTATE_ARGS);
export type RotateArgs = Static<typeof RotateArgs>;

/** What a write changed (never the secret), with keepass-mcp's warnings on naming and missing facts. */
export const Written = obj({ uuid: str(), path: str(), warnings: arr(str()) });
export type Written = Static<typeof Written>;

/** keepass-mcp's guides to naming entries and writing them, `keepass://guidelines/<topic>`. */
export const GuideTopic = oneOf(
	"overview",
	"namespacing",
	"credentials",
	"service-tokens",
	"keys-and-certs",
	"otp-and-mfa",
	"notes-and-annotations",
);
export type GuideTopic = Static<typeof GuideTopic>;

/** A vault's one view. */
export const VaultView = keepassPlugin.view("vault");

/** A KeePass vault served by a keepass-mcp server. */
export const VaultKind = keepassPlugin.thing("vault", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	input: obj({ source: VaultSource }),
	state: { connection: VaultConnection },
	methods: {
		overview: method(undefined, VaultOverview),
		health: method(undefined, VaultHealth),
		search: method(SearchArgs, SearchResult),
		entry: method(obj({ target: EntryTarget }), EntryDetail),
		inspectKey: method(obj({ target: EntryTarget }), KeyDetails),
		/** keepass-mcp's plan for `goal`, as text. */
		help: method(obj({ goal: str({ max: 500 }) }), str()),
		/** One of its guides, as Markdown. */
		guide: method(obj({ topic: GuideTopic }), str()),
		code: method(obj({ target: EntryTarget }), OneTimeCode),
		/** One field's value: `Password`, `Notes` or a custom field's name. Agents get no TOTP seed or private key. */
		secret: method(RevealArgs, Revealed),
		/** Looks for weak, reused, old and unprotected secrets: says which entries, never the secret or its length. */
		audit: method(undefined, Audit),
		create: method(CreateArgs, Written),
		/** Makes an Ed25519 SSH key pair in a new entry; refused where one exists. */
		createKey: method(obj({ path: NewPath, comment: opt(str({ max: 256 })) }), KeyDetails),
		rotate: method(RotateArgs, Written),
		/** Whether `request`, settled, has a yes of someone who may write this vault themselves. */
		approved: method(obj({ request: str({ max: 200 }) }), bool()),
		/** Opens the vault with `password`, then saves it; saves nothing when it doesn't open. */
		connect: method(obj({ password: str({ max: 4096 }) }), VaultOverview),
		/** Forgets the saved password. */
		disconnect: method(),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["connection", "overview", "health", "search", "entry", "inspectKey", "help", "guide"],
			atLeast: viewer,
		},
		use: {
			label: messages.message("tickUse"),
			gives: ["read", "code", "secret", "audit"],
			atLeast: { people: participant, agents: editor },
		},
		write: {
			label: messages.message("tickWrite"),
			gives: ["use", "create", "createKey", "rotate", "approved"],
			atLeast: editor,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["read", "connect", "disconnect"],
			atLeast: admin,
		},
	},
});

/** What a person is asked about: the vault's name and the entry's path. */
export const RotateInput = obj({ vault: str(), path: str() });
export type RotateInput = Static<typeof RotateInput>;

/** Replace a password an agent asked to? The rotating call waits for the answer. */
export const RotateApproval = keepassPlugin.request("rotate", {
	version: 1,
	input: RotateInput,
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: editor },
	raisedBy: "agents",
	workerRaise: true,
	// The waiting call learns the answer itself, so no turn of its own.
	notice: false,
	title: messages.message("rotateRequest"),
	describe: ({ vault, path }) => `Replace the password of ${path} in ${vault}`,
	waiting: "Waiting for a person to approve replacing the secret",
});

export type VaultId = IdOf<typeof VaultKind>;
export const VaultId = str<VaultId>();
