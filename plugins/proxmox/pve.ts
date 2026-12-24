// A small client of the Proxmox VE API (`/api2/json`) with an API token. Every request connects by itself: the TLS
// certificate is checked on the open socket, against the trusted fingerprint or the public certificate authorities,
// before one byte of the request (and so the token) is written.
import { request as httpRequest, type IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { type TLSSocket, connect as tlsConnect } from "node:tls";
import { gunzipSync } from "node:zlib";
import type { Certificate, ProblemKind } from "./contract.ts";

/** The port of a Proxmox server's API when an address names none. */
const DEFAULT_PORT = 8006;
const TIMEOUT_MS = 15_000;
const RESPONSE_MAX = 16 * 1024 * 1024;
const DETAIL_MAX = 500;

/** Where and as whom to call. `fingerprint` is empty for a certificate that public authorities vouch for. */
export type PveTarget = {
	readonly url: string;
	readonly tokenId: string;
	readonly fingerprint: string;
	readonly secret: string;
};

/** A failed call: why, in one of the kinds a page tells apart, and Proxmox's own words. Never holds the token. */
export class PveError extends Error {
	readonly problem: ProblemKind;

	constructor(problem: ProblemKind, detail: string) {
		super(clean(detail));
		this.name = "PveError";
		this.problem = problem;
	}
}

/** `user@realm!token`, as Proxmox names an API token. */
export function isTokenId(text: string): boolean {
	return /^[^\s@!=:/]+@[A-Za-z][\w.-]*![A-Za-z][\w.-]*$/.test(text);
}

/** A token's secret: Proxmox makes UUIDs; anything that could end a header is refused. */
export function isSecret(text: string): boolean {
	return /^[\w-]{8,200}$/.test(text);
}

/** `https://host:port` of what a person typed (`pve.lan`, `10.0.0.2:8006`, the web page's address), or undefined. */
export function parseAddress(typed: string): string | undefined {
	const text = typed.trim();
	const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
	let url: URL;
	try {
		url = new URL(withScheme);
	} catch {
		return undefined;
	}
	if (url.protocol !== "https:" || url.hostname === "" || url.username !== "" || url.password !== "") return undefined;
	// `URL` drops https's own port, which here is not the default: read it as typed.
	const port = url.port !== "" ? url.port : /^https:\/\/[^/?#]*:0*443(?:[/?#]|$)/i.test(withScheme) ? "443" : "";
	return `https://${url.hostname}:${port === "" ? DEFAULT_PORT : port}`;
}

/** A fingerprint in the one form compared: 32 upper-case pairs with colons, or undefined. */
export function parseFingerprint(typed: string): string | undefined {
	const hex = typed.replace(/[\s:]/g, "").toUpperCase();
	return /^[0-9A-F]{64}$/.test(hex) ? (hex.match(/../g) ?? []).join(":") : undefined;
}

/** The certificate the server at `url` shows, and whether public authorities vouch for it. Sends nothing else. */
export async function readCertificate(
	url: string,
	signal: AbortSignal | undefined,
): Promise<{ readonly certificate: Certificate; readonly trusted: boolean }> {
	const socket = await openSocket(url, false, limited(signal));
	try {
		const peer = socket.getPeerCertificate();
		return {
			trusted: socket.authorized,
			certificate: {
				fingerprint: peer.fingerprint256 ?? "",
				subject: nameOf(peer.subject),
				issuer: nameOf(peer.issuer),
				validTo: peer.valid_to ?? "",
			},
		};
	} finally {
		socket.destroy();
	}
}

/** What a call takes, by Proxmox's own names; undefined ones are left out. */
export type Params = Readonly<Record<string, unknown>>;

/** `params` as a form: booleans as 0 and 1, a list as its name repeated. */
function formOf(params: Params): string {
	const form = new URLSearchParams();
	for (const [name, value] of Object.entries(params))
		for (const each of Array.isArray(value) ? value : [value])
			if (each !== undefined) form.append(name, typeof each === "boolean" ? (each ? "1" : "0") : String(each));
	return form.toString();
}

/** One Proxmox server, called with one token. */
export class PveClient {
	readonly #target: PveTarget;
	readonly #signal: AbortSignal | undefined;

	/** Calls end with `signal`, and each by itself after 15 seconds, or a shorter limit of its own. */
	constructor(target: PveTarget, signal: AbortSignal | undefined) {
		this.#target = target;
		this.#signal = signal;
	}

	/** A read, given up after `limitMs`. */
	get(path: string, params: Params = {}, limitMs = TIMEOUT_MS): Promise<unknown> {
		return this.call("GET", path, params, limitMs);
	}

	post(path: string, params: Params = {}): Promise<unknown> {
		return this.call("POST", path, params);
	}

	delete(path: string): Promise<unknown> {
		return this.call("DELETE", path);
	}

	/** One call; `params` go in the query of a GET or DELETE, and in the body of the rest. */
	call(
		method: "GET" | "POST" | "PUT" | "DELETE",
		path: string,
		params: Params = {},
		limitMs = TIMEOUT_MS,
	): Promise<unknown> {
		const form = formOf(params);
		if (method === "POST" || method === "PUT") return this.#call(method, path, form, limitMs);
		return this.#call(method, form === "" ? path : `${path}?${form}`, undefined, limitMs);
	}

	async #call(method: string, path: string, body: string | undefined, limitMs: number): Promise<unknown> {
		const { url, tokenId, fingerprint, secret } = this.#target;
		const signal = limited(this.#signal, limitMs);
		const socket = await openSocket(url, fingerprint === "", signal);
		try {
			if (fingerprint !== "") {
				const shown = socket.getPeerCertificate().fingerprint256 ?? "";
				if (shown !== fingerprint) throw new PveError("changed", `The server now shows the certificate ${shown}.`);
			}
			const { hostname, port } = new URL(url);
			const response = await send(
				socket,
				{
					method,
					path: `/api2/json${path}`,
					headers: {
						Host: `${hostname}:${port === "" ? 443 : port}`,
						Accept: "application/json",
						Authorization: `PVEAPIToken=${tokenId}=${secret}`,
						Connection: "close",
						...(body === undefined
							? {}
							: {
									"Content-Type": "application/x-www-form-urlencoded",
									"Content-Length": String(Buffer.byteLength(body)),
								}),
					},
				},
				body,
				signal,
			);
			return await answerOf(response);
		} catch (error) {
			throw asPveError(error);
		} finally {
			socket.destroy();
		}
	}
}

/** An open TLS connection to `url`; with `verify`, only one whose certificate public authorities vouch for. */
function openSocket(url: string, verify: boolean, signal: AbortSignal): Promise<TLSSocket> {
	const { hostname, port } = new URL(url);
	const host = hostname.replace(/^\[|\]$/g, "");
	return new Promise((resolve, reject) => {
		if (signal.aborted) return reject(asPveError(signal.reason));
		const socket = tlsConnect({
			host,
			port: port === "" ? 443 : Number(port),
			...(isIP(host) === 0 ? { servername: host } : {}),
			// Checked below, so the caller learns a certificate problem from any other.
			rejectUnauthorized: false,
			ALPNProtocols: ["http/1.1"],
		});
		const fail = (error: unknown) => {
			signal.removeEventListener("abort", aborted);
			socket.destroy();
			reject(asPveError(error));
		};
		const aborted = () => fail(signal.reason);
		signal.addEventListener("abort", aborted, { once: true });
		socket.once("error", fail);
		socket.once("secureConnect", () => {
			if (verify && !socket.authorized) {
				fail(new PveError("untrusted", String(socket.authorizationError ?? "The certificate is not trusted")));
				return;
			}
			signal.removeEventListener("abort", aborted);
			socket.off("error", fail);
			// A later error reaches the request; one between the two must not end the process.
			socket.on("error", () => {});
			resolve(socket);
		});
	});
}

/** Sends one request over `socket`, already open and checked; its response's head. */
function send(
	socket: TLSSocket,
	options: { readonly method: string; readonly path: string; readonly headers: Readonly<Record<string, string>> },
	body: string | undefined,
	signal: AbortSignal,
): Promise<IncomingMessage> {
	return new Promise((resolve, reject) => {
		const request = httpRequest({ ...options, createConnection: () => socket, signal }, resolve);
		request.on("error", reject);
		request.end(body);
	});
}

/** The `data` of Proxmox's answer; a refusal throws with its words. */
async function answerOf(response: IncomingMessage): Promise<unknown> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of response) {
		size += chunk.length;
		if (size > RESPONSE_MAX) throw new PveError("error", "The server's answer is too large");
		chunks.push(chunk);
	}
	const status = response.statusCode ?? 0;
	const parsed = parseJson(plain(Buffer.concat(chunks), response.headers["content-encoding"]).toString("utf8"));
	if (status >= 200 && status < 300) {
		if (isRecord(parsed) && "data" in parsed) return parsed.data;
		throw new PveError("error", "The server's answer is not Proxmox's: is this a Proxmox VE address?");
	}
	const words = refusalWords(parsed, response.statusMessage ?? "") || `HTTP ${status}`;
	if (status === 401) throw new PveError("unauthorized", words);
	if (status === 403) throw new PveError("forbidden", words);
	throw new PveError("error", words);
}

/** `body` unpacked: Proxmox zips a few answers, such as a node's journal, though it was never asked to. */
function plain(body: Buffer, encoding: string | undefined): Buffer {
	if (encoding !== "gzip") return body;
	try {
		return gunzipSync(body, { maxOutputLength: RESPONSE_MAX });
	} catch {
		throw new PveError("error", "The server's answer can't be unpacked, or is too large");
	}
}

/** A refusal in Proxmox's words: its message, then what it says of each field. */
function refusalWords(parsed: unknown, statusMessage: string): string {
	if (!isRecord(parsed)) return statusMessage;
	const message = typeof parsed.message === "string" && parsed.message.trim() !== "" ? parsed.message : statusMessage;
	const fields = isRecord(parsed.errors)
		? Object.entries(parsed.errors).map(([field, text]) => `${field}: ${String(text).trim()}`)
		: [];
	return [message.trim(), ...fields].filter((part) => part !== "").join(" ");
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/** `signal` with the time limit of one call. */
function limited(signal: AbortSignal | undefined, limitMs = TIMEOUT_MS): AbortSignal {
	const timeout = AbortSignal.timeout(limitMs);
	return signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
}

function asPveError(error: unknown): unknown {
	if (error instanceof PveError) return error;
	if (error instanceof Error) {
		if (error.name === "TimeoutError") return new PveError("unreachable", "The server took too long to answer");
		// The caller gave up: not a finding about the server.
		if (error.name === "AbortError") {
			const cause = error.cause;
			return cause instanceof Error && cause.name === "TimeoutError" ? asPveError(cause) : error;
		}
		const code = "code" in error ? String(error.code) : "";
		// OpenSSL's words for a server that speaks plain HTTP, or no TLS at all, name only its own source lines.
		if (code.startsWith("ERR_SSL_") || code === "EPROTO")
			return new PveError("unreachable", "The server doesn't answer over HTTPS at this address");
		return new PveError("unreachable", error.message || code || error.name);
	}
	return error;
}

/** A certificate name's common name, else its organization. */
function nameOf(name: { readonly CN?: unknown; readonly O?: unknown } | undefined): string {
	const text = name?.CN ?? name?.O ?? "";
	return clean(Array.isArray(text) ? text.join(", ") : String(text));
}

/** One line of bounded length. */
function clean(text: string): string {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > DETAIL_MAX ? `${line.slice(0, DETAIL_MAX)}…` : line;
}

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
