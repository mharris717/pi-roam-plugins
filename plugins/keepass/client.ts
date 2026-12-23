// keepass-mcp as `rcarmo.keepass` calls it: one tool call per connection, so the master password is in memory only
// while a call runs. The answers are another program's JSON: each is read field by field into the contract's shape, and
// whatever else it carries (notes, custom field values, seeds) is dropped here.

import { type MessageData, PluginError } from "@earendil-works/pi-roam/v1";
import {
	McpAuthRequiredError,
	McpClient,
	McpError,
	McpHttpError,
	McpTimeoutError,
	StreamableHttpTransport,
} from "@earendil-works/pi-roam/v1/server";
import {
	type EntryDetail,
	type EntrySummary,
	type KeyDetails,
	messages,
	type OneTimeCode,
	SEARCH_LIMIT,
	type SearchArgs,
	type SearchResult,
	type VaultOverview,
} from "./contract.ts";
import { keepassPlugin } from "./plugin.ts";

/** Opening a vault runs its key derivation, which takes seconds on a small machine. */
const TIMEOUT_MS = 30_000;
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
const MAX_REASON = 300;

const CLIENT = { name: "pi-roam-keepass", version: "1", requestTimeoutMs: TIMEOUT_MS };

/** Where a vault is served, with the password that opens it. */
export type VaultAccess = { readonly url: string; readonly password: string };

type Fields = Readonly<Record<string, unknown>>;

/** A refusal with a code of this plugin's, English for logs and agents and `message` for people. */
export function refusal(code: string, text: string, message: MessageData): PluginError {
	return new PluginError(keepassPlugin.id(code), `keepass: ${text}`, { message });
}

/** `text` as the server address to save, or a refusal: the password goes there on every call. */
export function checkUrl(text: string): string {
	const bad = () => refusal("bad-url", "not an http or https address", messages.message("badUrl"));
	let url: URL;
	try {
		url = new URL(text.trim());
	} catch {
		throw bad();
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") throw bad();
	if (url.username !== "" || url.password !== "" || url.hash !== "") throw bad();
	if (url.protocol === "http:" && !isLoopback(url.hostname)) {
		throw refusal("needs-https", "plain http is for this machine only", messages.message("needsHttps"));
	}
	return url.href;
}

function isLoopback(hostname: string): boolean {
	return hostname === "localhost" || hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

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
	};
}

export async function search(access: VaultAccess, args: SearchArgs, signal?: AbortSignal): Promise<SearchResult> {
	const answer = await callTool(
		access,
		"keepass_search",
		{
			query: args.query,
			// One more than shown, to know whether there are more.
			limit: SEARCH_LIMIT + 1,
			...(args.path === undefined ? {} : { path_prefix: args.path }),
			...(args.hasCode === undefined ? {} : { has_otp: args.hasCode }),
		},
		signal,
	);
	const entries = list(answer.entries).map((entry) => summaryOf(fields(entry)));
	return { entries: entries.slice(0, SEARCH_LIMIT), more: entries.length > SEARCH_LIMIT };
}

export async function entry(access: VaultAccess, target: string, signal?: AbortSignal): Promise<EntryDetail> {
	const found = fields((await callTool(access, "keepass_get_entry", { target }, signal)).entry);
	return {
		entry: { ...summaryOf(found), hasNotes: text(found.notes).trim() !== "" },
		fields: list(found.custom_fields).map((field) => text(fields(field).key)),
		attachments: list(found.attachments).map((attachment) => text(fields(attachment).name)),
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
	const found = fields(answer.inspection);
	const subject = text(found.cert_subject);
	return {
		path: text(answer.path),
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

export async function secret(
	access: VaultAccess,
	target: string,
	field: string,
	signal?: AbortSignal,
): Promise<{ readonly field: string; readonly value: string }> {
	const found = await callTool(access, "keepass_get_secret", { target, field }, signal);
	if (typeof found.value !== "string") throw notKeepass("a secret without a value");
	return { field: text(found.field), value: found.value };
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

/** Connects, calls one tool, and closes: its structured answer, or a refusal in words. */
async function callTool(
	{ url, password }: VaultAccess,
	tool: string,
	args: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<Fields> {
	const client = new McpClient(CLIENT);
	const transport = new StreamableHttpTransport({
		url,
		// A header takes bytes: a password outside ASCII goes as its UTF-8, which is how the server reads it.
		headers: { Authorization: `Bearer ${Buffer.from(password, "utf8").toString("latin1")}` },
		// The password must never follow a redirect to another address.
		fetch: (input, init) => fetch(input, { ...init, redirect: "error" }),
		openGetStream: false,
		maxMessageBytes: MAX_MESSAGE_BYTES,
	});
	try {
		await client.connect(transport);
		const result = await client.callTool(tool, args, signal === undefined ? {} : { signal });
		if (result.isError === true) {
			const reason = result.content.map((part) => (part.type === "text" ? part.text : "")).join(" ");
			throw refusedBy(reason.trim().slice(0, MAX_REASON));
		}
		if (result.structuredContent === undefined) throw notKeepass("an answer without structured content");
		return fields(result.structuredContent);
	} catch (error) {
		throw signal?.aborted === true ? error : problemOf(error);
	} finally {
		await client.close().catch(() => {});
	}
}

function refusedBy(reason: string): PluginError {
	return /^Invalid Bearer token/i.test(reason)
		? wrongPassword()
		: refusal("refused", reason, messages.message("refused", reason));
}

/** What a failed connection is, in words that never carry the request. */
function problemOf(error: unknown): Error {
	if (error instanceof PluginError) return error;
	if (error instanceof McpAuthRequiredError) return wrongPassword();
	if (error instanceof McpTimeoutError) {
		return refusal("timed-out", "the server did not answer in time", messages.message("timedOut"));
	}
	if (error instanceof McpHttpError) return notKeepass(`HTTP status ${error.status}`);
	if (error instanceof McpError) return notKeepass(`MCP error ${error.code}`);
	return refusal("unreachable", "the server can't be reached", messages.message("unreachable"));
}

function wrongPassword(): PluginError {
	return refusal("wrong-password", "the server refused the master password", messages.message("wrongPassword"));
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
