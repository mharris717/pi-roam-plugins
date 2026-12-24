// A stand-in keepass-mcp: MCP over HTTP with the master password as its bearer token, or over stdio with it in
// `KEEPASS_PASSWORD` (`stand-in-process.ts`), and the answers' shapes of the real one (0.x), what a reader must not see
// included. It writes nothing down: a write answers as if it had. The HTTP one records every request it gets.

import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

export const ENTRY = "11111111-1111-4111-8111-111111111111";
export const KEY = "22222222-2222-4222-8222-222222222222";
/** Values no lookup may answer. */
export const SECRETS = [
	"pw-SECRET",
	"note-SECRET",
	"seed-SECRET",
	"token-SECRET",
	"custom-data-SECRET",
	"new-SECRET",
] as const;

const SUMMARY = {
	uuid: ENTRY,
	path: "logins/github.com",
	title: "GitHub",
	kind: "login",
	username: "octocat",
	url: "https://github.com",
	tags: ["dev"],
	has_password: true,
	has_otp: true,
	has_notes: true,
	expires: false,
	expired: false,
};
const KEY_SUMMARY = {
	uuid: KEY,
	path: "keys/bastion",
	title: "Bastion",
	kind: "ssh_key",
	has_password: true,
	has_otp: false,
	has_notes: false,
	expires: true,
	expires_at: "2020-01-01T00:00:00Z",
	expired: true,
};

const INSPECTION = {
	has_private_key: true,
	key_algorithm: "ssh-ed25519",
	public_key: "ssh-ed25519 AAAA bastion",
	fingerprint_sha256: "SHA256:abc",
	comment: "bastion",
};

/** The entry's fields: `odd` holds a private key under a name that doesn't say so. */
const VALUES = {
	Password: "pw-SECRET",
	otp: "otpauth://totp/x?secret=seed-SECRET",
	private_key: "key-SECRET",
	odd: "-----BEGIN OPENSSH PRIVATE KEY-----\nkey-SECRET",
};

type Args = Readonly<Record<string, unknown>>;

function answer(tool: string, args: Args, bulk: number): object | string {
	switch (tool) {
		case "keepass_vault_info":
			return {
				overview: {
					database_name: "Lab",
					kdbx_version: "4.1",
					total_entries: 2,
					otp_configured_count: 1,
					expired_count: 1,
					read_only: false,
					top_namespaces: { keys: 1, logins: 1, archive: 3 },
				},
			};
		case "keepass_search": {
			const all = [
				SUMMARY,
				KEY_SUMMARY,
				...Array.from({ length: bulk }, (_, n) => ({ ...SUMMARY, uuid: `bulk-${n}` })),
			];
			const entries = all
				.filter((entry) => entry.title.toLowerCase().includes(String(args.query).toLowerCase()))
				.slice(0, Number(args.limit));
			return { count: entries.length, entries };
		}
		case "keepass_get_entry":
			if (args.target !== ENTRY && args.target !== KEY) return `item not found: ${String(args.target)}`;
			return {
				entry: {
					...(args.target === ENTRY ? SUMMARY : KEY_SUMMARY),
					password: "[REDACTED]",
					notes: args.target === ENTRY ? "note-SECRET" : "",
					custom_fields:
						args.target === ENTRY
							? [
									{ key: "otp", value: "otpauth://totp/x?secret=seed-SECRET", protected: false },
									{ key: "API token", value: "token-SECRET", protected: false },
								]
							: [],
					custom_data: { extra: "custom-data-SECRET" },
					attachments: args.target === KEY ? [{ name: "id_ed25519", size_bytes: 400 }] : [],
				},
			};
		case "keepass_get_secret": {
			// Trims and ignores case, as the real one does.
			const asked = String(args.field).trim().toLowerCase();
			const found = Object.entries(VALUES).find(([name]) => name.toLowerCase() === asked);
			if (found === undefined) return `item not found: field ${String(args.field)}`;
			return { uuid: ENTRY, path: SUMMARY.path, field: found[0], value: found[1], protected: true };
		}
		case "keepass_get_otp":
			return args.target === ENTRY
				? { code: "123456", digits: 6, period: 30, remaining_seconds: 12, issuer: "GitHub", account: "octocat" }
				: "item not found: no OTP configured";
		case "keepass_inspect_key":
			return {
				path: KEY_SUMMARY.path,
				inspection: INSPECTION,
			};
		case "keepass_audit": {
			const finding = (code: string, uuid: string, path: string) => ({
				code,
				uuid,
				path,
				message: "Password/secret is only 9 characters long (< 14).",
			});
			return {
				checked_entries: 2,
				findings: [
					finding("EXPIRED_ENTRY", KEY, KEY_SUMMARY.path),
					finding("REUSED_PASSWORD", ENTRY, SUMMARY.path),
					finding("WEAK_SHORT_SECRET", ENTRY, SUMMARY.path),
					finding("SHALLOW_PATH", ENTRY, SUMMARY.path),
				],
			};
		}
		case "keepass_help":
			return {
				goal: args.task,
				summary: "Store it.",
				recommended: [
					{ tool: "keepass_search", why: "Checks whether it exists." },
					{ tool: "keepass_annotate_entry", why: "Adds notes." },
					{ tool: "keepass_upsert_entry", why: "Creates it; set expires_at." },
					{ tool: "keepass_get_entry", why: "Verifies it before keepass_move_entry." },
				],
				notes: ["Keep titles short.", "Pass generate_password=true.", "Set fields['mcp.rotation_days']."],
			};
		case "keepass_upsert_entry":
			if (args.path === SUMMARY.path) return "item already exists: entry already exists";
			return {
				created: true,
				entry: { ...SUMMARY, uuid: "new", path: args.path, password: "new-SECRET" },
				warnings: ["Set expires_at or custom field 'mcp.rotation_days'."],
			};
		case "keepass_store_key":
			return {
				created: args.path !== KEY_SUMMARY.path,
				entry: { ...KEY_SUMMARY, path: args.path },
				inspection: { ...INSPECTION, private_key: "new-SECRET" },
			};
		case "keepass_rotate_secret":
			return { status: "ok", result: { uuid: ENTRY, path: SUMMARY.path, new_value: "new-SECRET", warnings: [] } };
		default:
			return `unknown tool: ${tool}`;
	}
}

export type Message = { readonly id?: number; readonly method: string; readonly params?: Args };

/** The result of one request. */
export function resultOf({ method, params }: Message, bulk = 0): object {
	if (method === "initialize") {
		return {
			protocolVersion: params?.protocolVersion,
			capabilities: { tools: {}, resources: {} },
			serverInfo: { name: "keepass-mcp", version: "0.0.0" },
		};
	}
	if (method === "resources/read") {
		return { contents: [{ uri: params?.uri, mimeType: "text/markdown", text: `# Guide ${String(params?.uri)}` }] };
	}
	const found = answer(String(params?.name), (params?.arguments ?? {}) as Args, bulk);
	return typeof found === "string"
		? { isError: true, content: [{ type: "text", text: found }] }
		: { content: [{ type: "text", text: JSON.stringify(found) }], structuredContent: found };
}

export type StandIn = {
	readonly url: string;
	/** Each request's bearer token, as the UTF-8 it was sent in; `undefined` for none. */
	readonly tokens: (string | undefined)[];
	/** Each tool called. */
	readonly calls: { readonly tool: string; readonly args: Args }[];
	/** How many health checks came, and whether any carried the password. */
	readonly health: { asked: number; withPassword: boolean };
	close(): Promise<void>;
};

/** Starts one that opens with `password`; `redirect` answers every request with a redirect there instead. */
export async function standInKeepassMcp({
	password,
	bulk = 0,
	redirect,
	healthAt = "/healthz",
}: {
	readonly password: string;
	readonly bulk?: number;
	readonly redirect?: string;
	readonly healthAt?: string;
}): Promise<StandIn> {
	const tokens: (string | undefined)[] = [];
	const calls: StandIn["calls"] = [];
	const health = { asked: 0, withPassword: false };
	const server = createServer(async (request, response) => {
		const token = tokenOf(request);
		if (request.url === healthAt) {
			health.asked++;
			health.withPassword ||= token !== undefined;
			response.writeHead(200, { "Content-Type": "application/json" });
			return void response.end(JSON.stringify({ status: "ok", service: "keepass-mcp" }));
		}
		tokens.push(token);
		if (redirect !== undefined) return void response.writeHead(307, { Location: redirect }).end();
		if (token !== password) return void response.writeHead(401, { "WWW-Authenticate": "Bearer" }).end();
		if (request.method !== "POST") return void response.writeHead(request.method === "DELETE" ? 204 : 405).end();
		let body = "";
		for await (const chunk of request) body += String(chunk);
		const message = JSON.parse(body) as Message;
		if (message.id === undefined) return void response.writeHead(202).end();
		if (message.method === "tools/call") {
			calls.push({ tool: String(message.params?.name), args: (message.params?.arguments ?? {}) as Args });
		}
		const result = resultOf(message, bulk);
		response.writeHead(200, { "Content-Type": "application/json", "Mcp-Session-Id": "s1" });
		response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
		tokens,
		calls,
		health,
		close: () =>
			new Promise((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}

function tokenOf(request: IncomingMessage): string | undefined {
	const header = request.headers.authorization;
	return header === undefined ? undefined : Buffer.from(header.replace(/^Bearer /, ""), "latin1").toString("utf8");
}
