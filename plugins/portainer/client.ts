// The HTTP client of one Portainer endpoint: the API key goes only into the request header of the configured address,
// redirects are never followed, and every answer is bounded in time and size. Server facet only.

import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { portainerError } from "./contract.ts";

export interface Connection {
	readonly url: string;
	readonly allowInsecureTls: boolean;
	readonly key: string;
}

export interface RequestOptions {
	readonly method?: string;
	readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;
	readonly body?: unknown;
	readonly headers?: Readonly<Record<string, string>>;
	readonly timeoutMs?: number;
	/** What to say when that time is up, where "didn't answer" would leave something out. */
	readonly late?: string;
	readonly maxBytes?: number;
	/** Past `maxBytes`: answer what came so far instead of failing. */
	readonly truncate?: boolean;
	readonly signal?: AbortSignal | undefined;
}

export interface RawAnswer {
	readonly status: number;
	readonly body: Buffer;
	readonly truncated: boolean;
}

export const DEFAULT_TIMEOUT_MS = 30_000;
/** Pulls and deployments. */
export const LONG_TIMEOUT_MS = 15 * 60_000;
const MAX_ANSWER_BYTES = 16 * 1024 * 1024;

/** A failed answer, with its HTTP status for callers that treat some as an outcome. */
export class HttpFailure extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

const NETWORK_WORDS: Readonly<Record<string, string>> = {
	ECONNREFUSED: "the connection was refused",
	ECONNRESET: "the connection was cut off",
	EHOSTUNREACH: "the host can't be reached",
	ENETUNREACH: "the network can't be reached",
	ENOTFOUND: "the host name wasn't found",
	EAI_AGAIN: "the host name couldn't be looked up",
	ETIMEDOUT: "the connection timed out",
};

function networkFailure(error: NodeJS.ErrnoException, connection: Connection): Error {
	const code = error.code ?? "";
	if (/CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|ALTNAME/.test(code)) {
		return portainerError(
			`Portainer's TLS certificate isn't trusted (${code}). Allow a self-signed certificate in the endpoint's settings if that is expected.`,
		);
	}
	if (code === "EPROTO") {
		return portainerError(`${connection.url} doesn't speak HTTPS there. Check the scheme and the port.`);
	}
	return portainerError(
		`Can't reach Portainer at ${connection.url}: ${NETWORK_WORDS[code] ?? (code || "request failed")}.`,
	);
}

/** Joins a Portainer API path to the endpoint's address, refusing one that would leave `/api/`. */
export function apiUrl(base: string, path: string, query: RequestOptions["query"] = {}): URL {
	const refuse = () => portainerError("A Portainer API path starts with /api/ and has no '..', query or fragment.");
	if (!path.startsWith("/api/") || /[\\?#\s]/.test(path) || /(^|\/)(\.|%2e){1,2}(\/|$)/i.test(path)) throw refuse();
	const root = new URL(base);
	const url = new URL(`${base}${path}`);
	if (url.origin !== root.origin || !url.pathname.startsWith(`${root.pathname.replace(/\/$/, "")}/api/`))
		throw refuse();
	for (const [name, value] of Object.entries(query)) {
		if (value !== undefined) url.searchParams.set(name, String(value));
	}
	return url;
}

export class PortainerClient {
	readonly #connection: Connection;

	constructor(connection: Connection) {
		this.#connection = connection;
	}

	/** Takes the key out of any text that leaves the server facet. */
	redact(text: string): string {
		const { key } = this.#connection;
		return key === "" ? text : text.replaceAll(key, "[redacted]");
	}

	/** Sends one request and answers it whatever its status. */
	async raw(path: string, options: RequestOptions = {}): Promise<RawAnswer> {
		const connection = this.#connection;
		const url = apiUrl(connection.url, path, options.query);
		const payload = options.body === undefined ? undefined : Buffer.from(JSON.stringify(options.body), "utf8");
		const headers: Record<string, string | number> = { accept: "application/json", ...options.headers };
		if (connection.key !== "") headers["x-api-key"] = connection.key;
		if (payload !== undefined) {
			headers["content-type"] = "application/json";
			headers["content-length"] = payload.byteLength;
		} else if (options.method !== undefined && options.method !== "GET") headers["content-length"] = 0;
		const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		const maxBytes = options.maxBytes ?? MAX_ANSWER_BYTES;

		return new Promise<RawAnswer>((resolve, reject) => {
			let settled = false;
			const finish = (act: () => void) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				options.signal?.removeEventListener("abort", onAbort);
				act();
			};
			const onResponse = (response: IncomingMessage) => {
				const chunks: Buffer[] = [];
				let size = 0;
				const done = (truncated: boolean) =>
					finish(() => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks), truncated }));
				response.on("data", (chunk: Buffer) => {
					const room = maxBytes - size;
					if (chunk.byteLength > room) {
						if (options.truncate) {
							chunks.push(chunk.subarray(0, room));
							done(true);
						} else {
							finish(() => reject(portainerError("Portainer's answer is too large. Ask for less at once.")));
						}
						request.destroy();
						return;
					}
					size += chunk.byteLength;
					chunks.push(chunk);
				});
				response.on("end", () => done(false));
				response.on("error", (error) => finish(() => reject(networkFailure(error, connection))));
			};
			const request =
				url.protocol === "https:"
					? httpsRequest(
							url,
							{ method: options.method ?? "GET", headers, rejectUnauthorized: !connection.allowInsecureTls },
							onResponse,
						)
					: httpRequest(url, { method: options.method ?? "GET", headers }, onResponse);
			const timer = setTimeout(() => {
				const seconds = Math.round(timeoutMs / 1000);
				finish(() => reject(portainerError(options.late ?? `Portainer didn't answer within ${seconds} s.`)));
				request.destroy();
			}, timeoutMs);
			const onAbort = () => {
				finish(() => reject(portainerError("The Portainer request was cancelled.")));
				request.destroy();
			};
			request.on("error", (error) => finish(() => reject(networkFailure(error, connection))));
			if (options.signal?.aborted) return onAbort();
			options.signal?.addEventListener("abort", onAbort, { once: true });
			request.end(payload);
		});
	}

	/** Sends one request and answers its bytes; a status of 400 or more, or a redirect, fails with Portainer's words. */
	async bytes(path: string, options: RequestOptions = {}): Promise<RawAnswer> {
		const answer = await this.raw(path, options);
		if (answer.status >= 200 && answer.status < 300) return answer;
		// Docker says "already so" with 304 (a start of a running container).
		if (answer.status === 304) return answer;
		throw new HttpFailure(answer.status, this.redact(failureText(answer)));
	}

	/** Sends one request and answers its JSON (`null` for an empty body). */
	// biome-ignore lint/suspicious/noExplicitAny: Portainer's and Docker's answers are read field by field, defensively.
	async json(path: string, options: RequestOptions = {}): Promise<any> {
		const { body } = await this.bytes(path, options);
		return parseJson(this.redact(body.toString("utf8")));
	}
}

function parseJson(text: string): unknown {
	if (text.trim() === "") return null;
	try {
		return JSON.parse(text);
	} catch {
		throw portainerError("That address answers, but not as Portainer's API does. Check the address and port.");
	}
}

/** Portainer's own words for a failure, else its status. */
export function failureText({ status, body }: Pick<RawAnswer, "status" | "body">): string {
	let words = "";
	try {
		const parsed = JSON.parse(body.toString("utf8")) as { message?: unknown; details?: unknown };
		const parts = [parsed.message, parsed.details].filter((part): part is string => typeof part === "string");
		words = [...new Set(parts)].join(": ").slice(0, 1000);
	} catch {
		// Not JSON: a proxy's page, whose text helps nobody.
	}
	if (status === 401) return "Portainer refused the API key. Set a new one in the endpoint's settings.";
	// Docker answers 403 too, for a network still in use.
	if (status === 403 && (words === "" || /denied|forbidden|permission|unauthori[sz]ed/i.test(words))) {
		return "The API key's Portainer user may not do that.";
	}
	if (status >= 300 && status < 400) return "Portainer's address redirects elsewhere. Set the final address instead.";
	return words || `Portainer answered with status ${status}.`;
}
