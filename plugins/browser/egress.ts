// The gate every connection of a managed browser goes through: an HTTP proxy on loopback, one per browser. A plain
// HTTP request names its whole URL, which the gate judges; an encrypted one (and every WebSocket) names only its host
// and port, which pass once the browser's request interception admitted a URL there (`admit`), or when the host's root
// is allowed. So device policy holds for what interception does not see: workers, WebSockets, preconnects.

import {
	createServer,
	request as httpRequest,
	type IncomingMessage,
	type OutgoingHttpHeaders,
	type Server,
} from "node:http";
import { type AddressInfo, connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";

/** Whether the browser may reach `url` now. */
export type Judge = (url: string) => boolean;

/** Headers for the hop between Chromium and the gate, never sent on. */
const HOP_HEADERS = ["proxy-connection", "proxy-authorization", "keep-alive", "te", "trailer"];

/** How long a connection to a site may take to open. */
const CONNECT_MS = 20_000;

/** One browser's gate. */
export class EgressGate {
	readonly #judge: Judge;
	readonly #server: Server;
	readonly #sockets = new Map<Duplex, string>();
	/** The origins a judged request was admitted to: what an encrypted connection may open. */
	readonly #admitted = new Set<string>();

	private constructor(judge: Judge) {
		this.#judge = judge;
		this.#server = createServer((request, response) => {
			const url = plainUrl(request);
			if (url === undefined || !this.#judge(url.href)) {
				response.writeHead(403, { "content-type": "text/plain" }).end("Blocked by device policy.");
				return;
			}
			const headers: OutgoingHttpHeaders = { ...request.headers, host: url.host };
			for (const name of HOP_HEADERS) delete headers[name];
			const onward = httpRequest(
				{
					host: bare(url.hostname),
					port: url.port || 80,
					method: request.method,
					path: url.pathname + url.search,
					headers,
				},
				(answer) => {
					response.writeHead(answer.statusCode ?? 502, answer.statusMessage, answer.headers);
					answer.pipe(response);
				},
			);
			onward.setTimeout(CONNECT_MS, () => {
				if (onward.socket?.connecting === true) onward.destroy(new Error("timed out"));
			});
			onward.on("error", () => {
				if (response.headersSent) response.destroy();
				else response.writeHead(502).end();
			});
			response.on("close", () => onward.destroy());
			request.pipe(onward);
		});
		this.#server.on("connect", (request: IncomingMessage, client: Duplex, head: Buffer) => {
			this.#tunnel(request.url ?? "", client, head);
		});
		this.#server.on("clientError", (_error, socket) => socket.destroy());
	}

	/** Opens a gate judging with `judge` on a free loopback port. */
	static async open(judge: Judge): Promise<EgressGate> {
		const gate = new EgressGate(judge);
		await new Promise<void>((resolve, reject) => {
			gate.#server.once("error", reject);
			gate.#server.listen(0, "127.0.0.1", resolve);
		});
		return gate;
	}

	get port(): number {
		return (this.#server.address() as AddressInfo).port;
	}

	/** Remembers that `url` was judged and admitted: encrypted connections to its host and port may open. */
	admit(url: string): void {
		const authority = authorityOf(url);
		if (authority !== undefined) this.#admitted.add(authority);
	}

	/** Judges again after the policy changed: forgets what was admitted and ends the tunnels no longer allowed. */
	recheck(): void {
		this.#admitted.clear();
		for (const [socket, authority] of this.#sockets) if (!this.#rootAllowed(authority)) socket.destroy();
	}

	/** Ends the gate and every connection through it. */
	close(): void {
		this.#server.close();
		this.#server.closeAllConnections();
		for (const socket of this.#sockets.keys()) socket.destroy();
	}

	/** Whether the root of `authority` is allowed: as the scheme its port says, or as both where the port says neither. */
	#rootAllowed(authority: string): boolean {
		const secure = () => this.#judge(`https://${authority}/`);
		const plain = () => this.#judge(`http://${authority}/`);
		if (authority.endsWith(":443")) return secure();
		return authority.endsWith(":80") ? plain() : secure() && plain();
	}

	#tunnel(authority: string, client: Duplex, head: Buffer): void {
		client.on("error", () => client.destroy());
		const target = URL.parse(`http://${authority}`);
		if (target === null || (target.port === "" && !authority.endsWith(":80"))) {
			client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
			return;
		}
		const port = Number(target.port || 80);
		const named = `${target.hostname}:${port}`;
		if (!this.#admitted.has(named) && !this.#rootAllowed(named)) {
			client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
			return;
		}
		const site: Socket = connect({ host: bare(target.hostname), port, timeout: CONNECT_MS });
		this.#sockets.set(client, named);
		client.once("close", () => {
			this.#sockets.delete(client);
			site.destroy();
		});
		site.once("connect", () => {
			site.setTimeout(0);
			client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
			if (head.length > 0) site.write(head);
			site.pipe(client);
			client.pipe(site);
		});
		site.once("timeout", () => site.destroy(new Error("timed out")));
		site.once("error", () => {
			if (site.bytesRead === 0 && client.writable) client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
			else client.destroy();
		});
		site.once("close", () => client.destroy());
	}
}

/** A proxied plain request's URL; `undefined` for anything else. */
function plainUrl(request: IncomingMessage): URL | undefined {
	const url = URL.parse(request.url ?? "");
	return url !== null && url.protocol === "http:" ? url : undefined;
}

/** `url`'s host and port, its scheme's port spelled out; `undefined` for no web address. */
function authorityOf(text: string): string | undefined {
	const url = URL.parse(text);
	if (url === null) return undefined;
	const port = { "http:": 80, "ws:": 80, "https:": 443, "wss:": 443 }[url.protocol];
	return port === undefined ? undefined : `${url.hostname}:${url.port || port}`;
}

/** A host name as a socket takes it: an IPv6 address without its brackets. */
function bare(hostname: string): string {
	return hostname.replace(/^\[|\]$/g, "");
}
