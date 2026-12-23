// A stand-in keepass-mcp server: MCP over HTTP with the master password as its bearer token, one vault in memory, and
// the answers' shapes of the real one (0.x), what a reader must not see included. It records every request it gets.

import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

export const ENTRY = "11111111-1111-4111-8111-111111111111";
export const KEY = "22222222-2222-4222-8222-222222222222";
/** Values no lookup may answer. */
export const SECRETS = ["pw-SECRET", "note-SECRET", "seed-SECRET", "token-SECRET", "custom-data-SECRET"] as const;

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
	has_password: false,
	has_otp: false,
	has_notes: false,
	expires: true,
	expires_at: "2020-01-01T00:00:00Z",
	expired: true,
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
					read_only: true,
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
		case "keepass_get_secret":
			return args.field === "Password"
				? { uuid: ENTRY, path: SUMMARY.path, field: "Password", value: "pw-SECRET", protected: true }
				: `item not found: field ${String(args.field)}`;
		case "keepass_get_otp":
			return args.target === ENTRY
				? { code: "123456", digits: 6, period: 30, remaining_seconds: 12, issuer: "GitHub", account: "octocat" }
				: "item not found: no OTP configured";
		case "keepass_inspect_key":
			return {
				path: KEY_SUMMARY.path,
				inspection: {
					has_private_key: true,
					key_algorithm: "ssh-ed25519",
					public_key: "ssh-ed25519 AAAA bastion",
					fingerprint_sha256: "SHA256:abc",
					comment: "bastion",
				},
			};
		default:
			return `unknown tool: ${tool}`;
	}
}

export type StandIn = {
	readonly url: string;
	/** Each request's bearer token, as the UTF-8 it was sent in; `undefined` for none. */
	readonly tokens: (string | undefined)[];
	/** Each tool called. */
	readonly calls: string[];
	close(): Promise<void>;
};

/** Starts one that opens with `password`; `redirect` answers every request with a redirect there instead. */
export async function standInKeepassMcp({
	password,
	bulk = 0,
	redirect,
}: {
	readonly password: string;
	readonly bulk?: number;
	readonly redirect?: string;
}): Promise<StandIn> {
	const tokens: (string | undefined)[] = [];
	const calls: string[] = [];
	const server = createServer(async (request, response) => {
		const token = tokenOf(request);
		tokens.push(token);
		if (redirect !== undefined) return void response.writeHead(307, { Location: redirect }).end();
		if (token !== password) return void response.writeHead(401, { "WWW-Authenticate": "Bearer" }).end();
		if (request.method !== "POST") return void response.writeHead(request.method === "DELETE" ? 204 : 405).end();
		let body = "";
		for await (const chunk of request) body += String(chunk);
		const message = JSON.parse(body) as { id?: number; method: string; params?: Args };
		if (message.id === undefined) return void response.writeHead(202).end();
		let result: object;
		if (message.method === "initialize") {
			result = {
				protocolVersion: message.params?.protocolVersion,
				capabilities: { tools: {} },
				serverInfo: { name: "keepass-mcp", version: "0.0.0" },
			};
		} else {
			const tool = String(message.params?.name);
			calls.push(tool);
			const found = answer(tool, (message.params?.arguments ?? {}) as Args, bulk);
			result =
				typeof found === "string"
					? { isError: true, content: [{ type: "text", text: found }] }
					: { content: [{ type: "text", text: JSON.stringify(found) }], structuredContent: found };
		}
		response.writeHead(200, { "Content-Type": "application/json", "Mcp-Session-Id": "s1" });
		response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
		tokens,
		calls,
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
