// Shared contract for `rcarmo.keepass`: the vault kind, what its lookups answer, and who may ask for each.
// Entries come without a single stored value but the user name, address and tags: notes and custom fields are named
// only, because a `.kdbx` file often leaves a TOTP seed or a token there unprotected. Values come from `secret`, one
// field a call, behind a tick of its own.

import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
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

/** Where a vault is served and whether a master password is saved for it (never the password). */
export const VaultConnection = obj({ url: str(), connected: bool() });
export type VaultConnection = Static<typeof VaultConnection>;

/** The open vault at a glance. */
export const VaultOverview = obj({
	name: str(),
	version: str(),
	entries: int({ min: 0 }),
	codes: int({ min: 0 }),
	expired: int({ min: 0 }),
	readOnly: bool(),
});
export type VaultOverview = Static<typeof VaultOverview>;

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

/** One entry: its summary, and the names of its custom fields and attachments. */
export const EntryDetail = obj({
	entry: EntrySummary,
	fields: arr(str()),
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

/** A vault's one view. */
export const VaultView = keepassPlugin.view("vault");

/** A KeePass vault served by a keepass-mcp server. */
export const VaultKind = keepassPlugin.thing("vault", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: { connection: VaultConnection },
	methods: {
		search: method(SearchArgs, SearchResult),
		entry: method(obj({ target: EntryTarget }), EntryDetail),
		inspectKey: method(obj({ target: EntryTarget }), KeyDetails),
		code: method(obj({ target: EntryTarget }), OneTimeCode),
		/** One field's value: `Password`, `Notes` or a custom field's name. */
		secret: method(RevealArgs, Revealed),
		/** Opens the vault with `password`, then saves both; saves nothing when it doesn't open. */
		connect: method(obj({ url: str({ max: 2048 }), password: str({ max: 4096 }) }), VaultOverview),
		/** Opens the vault with the saved password. */
		check: method(undefined, VaultOverview),
		/** Forgets the address and the saved password. */
		disconnect: method(),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["connection", "search", "entry", "inspectKey"],
			atLeast: viewer,
		},
		codes: { label: messages.message("tickCodes"), gives: ["read", "code"], atLeast: participant },
		// A session's own agents are never Admin: they reveal only where a person makes them one.
		reveal: {
			label: messages.message("tickReveal"),
			gives: ["read", "secret"],
			atLeast: { people: editor, agents: admin },
		},
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "connect", "check", "disconnect"],
			atLeast: editor,
		},
	},
});

export type VaultId = IdOf<typeof VaultKind>;
export const VaultId = str<VaultId>();
