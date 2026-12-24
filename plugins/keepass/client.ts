// keepass-mcp as `rcarmo.keepass` calls it: one tool call per connection, so the master password is in memory only
// while a call runs. The answers are another program's JSON: each is read field by field into the contract's shape, and
// whatever else it carries (notes, custom field values, seeds) is dropped here.

import { PluginError } from "@earendil-works/pi-roam/v1";
import {
	McpAuthRequiredError,
	McpClient,
	McpError,
	McpHttpError,
	McpTimeoutError,
	type McpTransport,
	StdioTransport,
	StreamableHttpTransport,
} from "@earendil-works/pi-roam/v1/server";
import {
	type Audit,
	type AuditIssue,
	type CreateArgs,
	type EntryDetail,
	type EntrySummary,
	FOLDERS,
	type GuideTopic,
	type KeyDetails,
	messages,
	type OneTimeCode,
	type RotateArgs,
	SEARCH_LIMIT,
	type SearchArgs,
	type SearchResult,
	type VaultHealth,
	type VaultOverview,
	type VaultSource,
	type Written,
} from "./contract.ts";
import { refusal } from "./problems.ts";
import { processArgs } from "./source.ts";

/** Opening a vault runs its key derivation, which takes seconds on a small machine. */
const TIMEOUT_MS = 30_000;
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
const MAX_REASON = 300;
const HEALTH_TIMEOUT_MS = 5_000;

const CLIENT = { name: "pi-roam-keepass", version: "1", requestTimeoutMs: TIMEOUT_MS };

/** How a vault is reached, with the password that opens it. */
export type VaultAccess = { readonly source: VaultSource; readonly password: string };

type Fields = Readonly<Record<string, unknown>>;

/** Refuses a password an `Authorization` header can't carry unchanged. */
export function checkPassword(password: string): void {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: these are what a header refuses.
	if (password === "" || password !== password.trim() || /[\x00-\x1f\x7f]/.test(password)) {
		throw refusal("bad-password", "not a usable master password", messages.message("badPassword"));
	}
}

export async function overview(access: VaultAccess, signal?: AbortSignal): Promise<VaultOverview> {
	const found = fields((await callTool(access, "keepass_vault_info", {}, signal)).overview);
	return {
		name: text(found.database_name),
		version: text(found.kdbx_version),
		entries: count(found.total_entries),
		codes: count(found.otp_configured_count),
		expired: count(found.expired_count),
		readOnly: found.read_only === true,
		folders: foldersOf(fields(found.top_namespaces)),
	};
}

/** The top folders with their counts: the conventional ones (also at 0), then the vault's own by name. */
function foldersOf(counts: Fields): VaultOverview["folders"] {
	const known: readonly string[] = FOLDERS;
	const others = Object.keys(counts).filter((name) => !known.includes(name));
	return [...known, ...others.sort()].map((name) => ({ name, entries: count(counts[name]) }));
}

/** Whether a server answers `healthz`, beside its endpoint or at its root; asked without the password. */
export async function health(source: VaultSource, signal?: AbortSignal): Promise<VaultHealth> {
	if (source.kind === "process") return "local";
	const timeout = AbortSignal.timeout(HEALTH_TIMEOUT_MS);
	const either = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
	const places = new Set(["healthz", "/healthz"].map((path) => new URL(path, source.url).href));
	for (const place of places) {
		try {
			const response = await fetch(place, { redirect: "error", signal: either });
			await response.body?.cancel();
			if (response.ok) return "answering";
		} catch (error) {
			if (signal?.aborted === true) throw error;
			return "down";
		}
	}
	return "down";
}

/** keepass-mcp's own most. */
const MOST_FOUND = 500;

export async function search(access: VaultAccess, args: SearchArgs, signal?: AbortSignal): Promise<SearchResult> {
	const answer = await callTool(
		access,
		"keepass_search",
		{
			query: args.query,
			limit: MOST_FOUND,
			...(args.path === undefined ? {} : { path_prefix: args.path }),
			...(args.hasCode === undefined ? {} : { has_otp: args.hasCode }),
		},
		signal,
	);
	const found = list(answer.entries).map((entry) => summaryOf(fields(entry)));
	// An empty query lists by place: the conventional folders first. Any other keeps keepass-mcp's best match first.
	const entries = args.query.trim() === "" ? found.sort((a, b) => folderRank(a.path) - folderRank(b.path)) : found;
	return { entries: entries.slice(0, SEARCH_LIMIT), more: entries.length > SEARCH_LIMIT };
}

function folderRank(path: string): number {
	const at = FOLDERS.findIndex((name) => path.startsWith(`${name}/`));
	return at === -1 ? FOLDERS.length : at;
}

/** One entry; `all` also names the fields that `secret` answers a person alone. */
export async function entry(
	access: VaultAccess,
	target: string,
	{ all }: { readonly all: boolean },
	signal?: AbortSignal,
): Promise<EntryDetail> {
	const detail = detailOf(fields((await callTool(access, "keepass_get_entry", { target }, signal)).entry));
	return all ? detail : { ...detail, fields: detail.fields.filter((name) => !WITHHELD_NAME.test(name)) };
}

/** Names of fields that hold a TOTP seed or a private key. Agents never get those: `code` and `inspectKey` use them. */
const WITHHELD_NAME = /^(?:otp$|totp|hotp|timeotp|hmacotp|private[ _-]?key)/i;
/** The same by what a value looks like, whatever its field is called. */
const WITHHELD_VALUE =
	/otpauth(?:-migration)?:\/\/|-----BEGIN [A-Z0-9 ]*PRIVATE KEY|AGE-SECRET-KEY-|PuTTY-User-Key-File/i;
/** Attachments that are a private key, which the entry's password may unlock. */
const KEY_FILE = /^id_[a-z0-9]+$|\.(?:pem|key|ppk|p12|pfx|gpg|asc)$/i;

function detailOf(found: Fields): EntryDetail {
	const custom = list(found.custom_fields).map((field) => text(fields(field).key));
	const attachments = list(found.attachments).map((attachment) => text(fields(attachment).name));
	const summary = summaryOf(found);
	const isKey =
		/^(?:ssh_key|tls_cert|gpg_key|age_key)$/.test(summary.kind) ||
		custom.some((name) => /^private[ _-]?key/i.test(name)) ||
		attachments.some((name) => KEY_FILE.test(name));
	return {
		entry: { ...summary, hasNotes: text(found.notes).trim() !== "" },
		// keepass-mcp's own notes on an entry, such as when it was last rotated, are no field of a person's.
		fields: custom.filter((name) => !name.startsWith("mcp.")),
		rotatable: summary.hasPassword && !isKey,
		attachments,
		modifiedAt: text(found.modified_at),
	};
}

export async function code(access: VaultAccess, target: string, signal?: AbortSignal): Promise<OneTimeCode> {
	const found = await callTool(access, "keepass_get_otp", { target }, signal);
	const digits = text(found.code);
	if (digits === "") throw notKeepass("a one-time code without a code");
	return {
		code: digits,
		period: Math.max(1, count(found.period)),
		remainingSeconds: count(found.remaining_seconds),
		issuer: text(found.issuer),
		account: text(found.account),
	};
}

export async function inspectKey(access: VaultAccess, target: string, signal?: AbortSignal): Promise<KeyDetails> {
	const answer = await callTool(access, "keepass_inspect_key", { target }, signal);
	return keyOf(text(answer.path), fields(answer.inspection));
}

function keyOf(path: string, found: Fields): KeyDetails {
	const subject = text(found.cert_subject);
	return {
		path,
		algorithm: text(found.key_algorithm),
		fingerprint: text(found.fingerprint_sha256),
		publicKey: text(found.public_key),
		comment: text(found.comment),
		hasPrivateKey: found.has_private_key === true,
		encrypted: found.encrypted_private_key === true,
		certificate:
			subject === "" && text(found.cert_not_after) === ""
				? null
				: {
						subject,
						issuer: text(found.cert_issuer),
						dnsNames: list(found.cert_dns_names).map(text),
						notBefore: text(found.cert_not_before),
						notAfter: text(found.cert_not_after),
						expired: found.cert_expired === true,
					},
	};
}

/** One field's value; a TOTP seed or a private key only with `all`. */
export async function secret(
	access: VaultAccess,
	target: string,
	field: string,
	{ all }: { readonly all: boolean },
	signal?: AbortSignal,
): Promise<{ readonly field: string; readonly value: string }> {
	const found = await callTool(access, "keepass_get_secret", { target, field }, signal);
	if (typeof found.value !== "string") throw notKeepass("a secret without a value");
	// Judged by the field keepass-mcp found, not the name asked for, which it trims and resolves.
	const name = text(found.field);
	if (!all && (WITHHELD_NAME.test(name) || WITHHELD_VALUE.test(found.value))) {
		throw refusal("withheld", `${name} holds a TOTP seed or a private key`, messages.message("withheld"));
	}
	return { field: name, value: found.value };
}

/** keepass-mcp's findings that say something of a secret; the rest are about naming. */
const ISSUES: Readonly<Record<string, AuditIssue>> = {
	REUSED_PASSWORD: "reused",
	WEAK_SHORT_SECRET: "weak",
	EXPIRED_ENTRY: "expired",
	EXPIRING_SOON: "expiring",
	ROTATION_OVERDUE: "overdue",
	UNPROTECTED_SECRET_FIELD: "unprotected",
};

/** The entries whose secrets need attention. The findings' own words are dropped: they tell a password's length. */
export async function audit(access: VaultAccess, signal?: AbortSignal): Promise<Audit> {
	const answer = await callTool(access, "keepass_audit", {}, signal);
	const entries = new Map<string, { uuid: string; path: string; issues: AuditIssue[] }>();
	for (const finding of list(answer.findings).map(fields)) {
		const issue = ISSUES[text(finding.code)];
		if (issue === undefined) continue;
		const uuid = text(finding.uuid);
		const found = entries.get(uuid) ?? { uuid, path: text(finding.path), issues: [] };
		if (!found.issues.includes(issue)) found.issues.push(issue);
		entries.set(uuid, found);
	}
	// The ones with the most wrong first; keepass-mcp's own order (severity, then path) breaks ties.
	const sorted = [...entries.values()].sort((a, b) => b.issues.length - a.issues.length);
	return {
		checked: count(answer.checked_entries),
		entries: sorted.slice(0, SEARCH_LIMIT),
		more: sorted.length > SEARCH_LIMIT,
	};
}

/** Refuses a new entry's path that isn't folders and a title. */
function checkPath(path: string): void {
	const parts = path.split("/").map((part) => part.trim());
	if (parts.length < 2 || parts.some((part) => part === "" || part === "." || part === "..")) {
		throw refusal("bad-entry-path", "a path is a folder and a title", messages.message("badEntryPath"));
	}
}

/** Makes an entry with a generated secret. */
export async function create(access: VaultAccess, args: CreateArgs, signal?: AbortSignal): Promise<Written> {
	checkPath(args.path);
	const answer = await callTool(
		access,
		"keepass_upsert_entry",
		{
			path: args.path,
			kind: args.kind,
			...(args.username === undefined ? {} : { username: args.username }),
			...(args.url === undefined ? {} : { url: args.url }),
			...(args.tags === undefined ? {} : { tags: args.tags }),
			...(args.expiresAt === undefined ? {} : { expires_at: args.expiresAt }),
			fields: {
				...(args.rotationDays === undefined ? {} : { "mcp.rotation_days": String(args.rotationDays) }),
				...(args.scopes === undefined ? {} : { "mcp.scopes": args.scopes }),
			},
			generate_password: true,
			generator: args.generator,
			mode: "create_only",
		},
		signal,
	);
	return writtenOf(fields(answer.entry), answer.warnings);
}

/** Makes an Ed25519 key pair in an entry of its own. */
export async function createKey(
	access: VaultAccess,
	{ path, comment }: { readonly path: string; readonly comment?: string },
	signal?: AbortSignal,
): Promise<KeyDetails> {
	checkPath(path);
	const args = {
		path,
		key_type: "ssh",
		generate: true,
		algorithm: "ed25519",
		...(comment === undefined ? {} : { principal: comment }),
	};
	// `keepass_store_key` replaces a key that is there: a rehearsal says whether one is.
	const rehearsed = await callTool(access, "keepass_store_key", { ...args, mode: "dry_run" }, signal);
	if (rehearsed.created !== true) {
		throw refusal("exists", "an entry exists at that path", messages.message("exists"));
	}
	const answer = await callTool(access, "keepass_store_key", args, signal);
	return keyOf(text(fields(answer.entry).path), fields(answer.inspection));
}

/** Replaces an entry's password with a generated one; the one before goes to the entry's history. */
export async function rotate(access: VaultAccess, args: RotateArgs, signal?: AbortSignal): Promise<Written> {
	if (!(await entry(access, args.target, { all: false }, signal)).rotatable) {
		throw refusal("not-rotatable", "the entry has no password to replace", messages.message("notRotatable"));
	}
	const answer = await callTool(
		access,
		"keepass_rotate_secret",
		{
			target: args.target,
			field: "Password",
			generate: true,
			generator: args.generator,
			...(args.note === undefined ? {} : { rotation_note: args.note }),
		},
		signal,
	);
	const result = fields(answer.result);
	return writtenOf(result, result.warnings);
}

/** keepass-mcp's tools by the names the agents have them under here. The rest have none. */
const TOOLS: Readonly<Record<string, string>> = {
	keepass_search: "search",
	keepass_get_entry: "entry",
	keepass_get_secret: "reveal",
	keepass_get_otp: "code",
	keepass_inspect_key: "inspect_key",
	keepass_upsert_entry: "create",
	keepass_store_key: "create_key",
	keepass_rotate_secret: "rotate",
	keepass_audit: "audit",
	keepass_help: "help",
};

/** keepass-mcp's words with the names of the tools and arguments the agents have here. */
function ownWords(words: string): string {
	return words
		.replace(/keepass_\w+/g, (name) => TOOLS[name] ?? name)
		.replace(/(?:custom field |fields\[)?'mcp\.rotation_days'\]?/g, "rotationDays")
		.replace(/(?:custom field |fields\[)?'mcp\.scopes'\]?/g, "scopes")
		.replaceAll("expires_at", "expiresAt");
}

/** Whether `words` tell to call a tool or give an argument that isn't here. */
const isForeign = (words: string) => /keepass_|mcp\.|\w=/.test(ownWords(words));

/** keepass-mcp's plan for a goal, as text: only the steps and notes that can be followed here. */
export async function help(access: VaultAccess, goal: string, signal?: AbortSignal): Promise<string> {
	const plan = await callTool(access, "keepass_help", { task: goal }, signal);
	const steps = list(plan.recommended)
		.map(fields)
		.filter((step) => text(step.tool) in TOOLS)
		.map((step, at) => {
			const why = text(step.why);
			return `${at + 1}. ${ownWords(text(step.tool))}${isForeign(why) ? "" : `: ${ownWords(why)}`}`;
		});
	const notes = list(plan.notes)
		.map(text)
		.filter((note) => !isForeign(note))
		.map((note) => `- ${ownWords(note)}`);
	return [text(plan.summary), ...steps, ...notes].join("\n");
}

/** One of keepass-mcp's guides, as Markdown. */
export async function guide(access: VaultAccess, topic: GuideTopic, signal?: AbortSignal): Promise<string> {
	return withClient(
		access,
		async (client) => {
			const { contents } = await client.readResource(
				`keepass://guidelines/${topic}`,
				signal === undefined ? {} : { signal },
			);
			return contents.map((part) => ("text" in part ? part.text : "")).join("\n");
		},
		signal,
	);
}

function writtenOf(found: Fields, warnings: unknown): Written {
	return {
		uuid: text(found.uuid),
		path: text(found.path),
		warnings: list(warnings).map((warning) => ownWords(text(warning))),
	};
}

function summaryOf(found: Fields): EntrySummary {
	return {
		uuid: text(found.uuid),
		path: text(found.path),
		title: text(found.title),
		kind: text(found.kind),
		username: text(found.username),
		url: text(found.url),
		tags: list(found.tags).map(text),
		hasPassword: found.has_password === true,
		hasCode: found.has_otp === true,
		hasNotes: found.has_notes === true,
		expiresAt: found.expires === true ? text(found.expires_at) : "",
		expired: found.expired === true,
	};
}

/** Calls one tool: its structured answer, or a refusal in words. */
async function callTool(
	access: VaultAccess,
	tool: string,
	args: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<Fields> {
	return withClient(
		access,
		async (client) => {
			const result = await client.callTool(tool, args, signal === undefined ? {} : { signal });
			if (result.isError === true) {
				const reason = result.content.map((part) => (part.type === "text" ? part.text : "")).join(" ");
				throw refusedBy(reason.trim().slice(0, MAX_REASON), access.source);
			}
			if (result.structuredContent === undefined) throw notKeepass("an answer without structured content");
			return fields(result.structuredContent);
		},
		signal,
	);
}

/** Connects, runs `use` and closes (a program started for it ends), its failure in words. */
async function withClient<T>(
	access: VaultAccess,
	use: (client: McpClient) => Promise<T>,
	signal?: AbortSignal,
): Promise<T> {
	const client = new McpClient(CLIENT);
	try {
		await client.connect(transportOf(access));
		return await use(client);
	} catch (error) {
		throw signal?.aborted === true ? error : problemOf(error, access.source);
	} finally {
		await client.close().catch(() => {});
	}
}

function transportOf({ source, password }: VaultAccess): McpTransport {
	if (source.kind === "process") {
		return new StdioTransport({
			command: source.command,
			args: processArgs(source),
			// Nothing of Pi's own environment but what finds and runs a program; the password never shows as an argument.
			inheritEnv: false,
			env: {
				...Object.fromEntries(
					["PATH", "HOME", "SystemRoot"].flatMap((name) => {
						const value = process.env[name];
						return value === undefined ? [] : [[name, value]];
					}),
				),
				KEEPASS_PASSWORD: password,
			},
			maxMessageBytes: MAX_MESSAGE_BYTES,
			maxStderrBytes: 4096,
		});
	}
	return new StreamableHttpTransport({
		url: source.url,
		// A header takes bytes: a password outside ASCII goes as its UTF-8, which is how the server reads it.
		headers: { Authorization: `Bearer ${Buffer.from(password, "utf8").toString("latin1")}` },
		// The password must never follow a redirect to another address.
		fetch: (input, init) => fetch(input, { ...init, redirect: "error" }),
		openGetStream: false,
		maxMessageBytes: MAX_MESSAGE_BYTES,
	});
}

function refusedBy(reason: string, source: VaultSource): PluginError {
	if (/already exists/i.test(reason)) return refusal("exists", reason, messages.message("exists"));
	// Over stdio it says there is no password when what it was given doesn't open the file, or there is no file.
	return /^(?:Invalid Bearer token|Vault authentication missing)/i.test(reason)
		? wrongPassword(source)
		: refusal("refused", reason, messages.message("refused", reason));
}

/** What a failed connection is, in words that never carry the request. */
function problemOf(error: unknown, source: VaultSource): Error {
	if (error instanceof PluginError) return error;
	if (error instanceof McpAuthRequiredError) return wrongPassword(source);
	if (error instanceof McpTimeoutError) {
		return refusal("timed-out", "the server did not answer in time", messages.message("timedOut"));
	}
	if (error instanceof McpHttpError) return notKeepass(`HTTP status ${error.status}`);
	if (error instanceof McpError) return notKeepass(`MCP error ${error.code}`);
	if (source.kind === "process") {
		return refusal("cant-start", "the keepass-mcp program can't be started", messages.message("cantStart"));
	}
	return refusal("unreachable", "the server can't be reached", messages.message("unreachable"));
}

function wrongPassword(source: VaultSource): PluginError {
	return source.kind === "process"
		? refusal("wrong-password", "the vault file did not open", messages.message("notOpened"))
		: refusal("wrong-password", "the server refused the master password", messages.message("wrongPassword"));
}

function notKeepass(why: string): PluginError {
	return refusal("not-keepass", `not a keepass-mcp server (${why})`, messages.message("notKeepass"));
}

function fields(value: unknown): Fields {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : {};
}

function list(value: unknown): readonly unknown[] {
	return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function count(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}
