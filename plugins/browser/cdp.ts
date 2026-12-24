// A Chrome DevTools Protocol client over Chromium's debugging pipe (`--remote-debugging-pipe`: NUL-separated JSON on
// file descriptors 3 and 4), so a managed browser never listens on a debugging port another local program could reach.
// Sessions are flat: every message names the target it is for.

import type { Readable, Writable } from "node:stream";

/** A protocol message's parameters or result, as JSON gives them. */
// biome-ignore lint/suspicious/noExplicitAny: the protocol's shapes are Chromium's; each caller reads the fields it names
export type CdpObject = Record<string, any>;

type Pending = {
	readonly method: string;
	readonly resolve: (result: CdpObject) => void;
	readonly reject: (error: Error) => void;
	readonly timer: ReturnType<typeof setTimeout>;
	readonly session: string | undefined;
};

/** A protocol event: its method, its parameters, and the session it came from (`undefined`: the browser's own). */
export type CdpEvent = { readonly method: string; readonly params: CdpObject; readonly session: string | undefined };

/** How long a command may take before it is given up. */
const COMMAND_MS = 30_000;

/** The largest single message taken from Chromium: a full-page screenshot fits, a runaway page does not. */
const MESSAGE_MAX = 64 * 1024 * 1024;

/** One pipe to one Chromium. */
export class CdpPipe {
	readonly #out: Writable;
	readonly #onEvent: (event: CdpEvent) => void;
	readonly #onClosed: () => void;
	readonly #pending = new Map<number, Pending>();
	#chunks: Buffer[] = [];
	#size = 0;
	#id = 0;
	#closed = false;

	constructor(out: Writable, input: Readable, onEvent: (event: CdpEvent) => void, onClosed: () => void) {
		this.#out = out;
		this.#onEvent = onEvent;
		this.#onClosed = onClosed;
		input.on("data", (chunk: Buffer) => this.#receive(chunk));
		input.on("close", () => this.close());
		input.on("error", () => this.close());
		out.on("error", () => this.close());
	}

	/** Sends `method` to `session` (the browser when `undefined`) and answers its result; rejects with its error. */
	send(method: string, params: CdpObject = {}, session?: string): Promise<CdpObject> {
		if (this.#closed) return Promise.reject(new Error("browser: Chromium is closed"));
		const id = ++this.#id;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.#pending.delete(id);
				reject(new Error(`browser: Chromium did not answer ${method} in time`));
			}, COMMAND_MS);
			this.#pending.set(id, { method, resolve, reject, timer, session });
			this.#out.write(
				`${JSON.stringify({ id, method, params, ...(session === undefined ? {} : { sessionId: session }) })}\0`,
			);
		});
	}

	/** Sends `method` and drops its answer: what no caller waits for, and a target that went meanwhile may refuse. */
	tell(method: string, params: CdpObject = {}, session?: string): void {
		this.send(method, params, session).catch(() => {});
	}

	/** Refuses what still waits for `session`: its target is gone, so no answer comes. */
	forget(session: string): void {
		for (const [id, pending] of this.#pending) {
			if (pending.session !== session) continue;
			this.#pending.delete(id);
			clearTimeout(pending.timer);
			pending.reject(new Error("browser: the page went away"));
		}
	}

	/** Ends the client: everything waiting is refused. Once. */
	close(): void {
		if (this.#closed) return;
		this.#closed = true;
		for (const pending of this.#pending.values()) {
			clearTimeout(pending.timer);
			pending.reject(new Error("browser: Chromium closed"));
		}
		this.#pending.clear();
		this.#chunks = [];
		this.#onClosed();
	}

	#receive(chunk: Buffer): void {
		if (this.#closed) return;
		let from = 0;
		for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, from)) {
			this.#chunks.push(chunk.subarray(from, end));
			const text = Buffer.concat(this.#chunks).toString("utf8");
			this.#chunks = [];
			this.#size = 0;
			from = end + 1;
			this.#message(text);
		}
		if (from >= chunk.length) return;
		this.#chunks.push(chunk.subarray(from));
		this.#size += chunk.length - from;
		if (this.#size > MESSAGE_MAX) this.close();
	}

	#message(text: string): void {
		const message = JSON.parse(text) as CdpObject;
		if (message.id === undefined) {
			this.#onEvent({ method: message.method, params: message.params ?? {}, session: message.sessionId });
			return;
		}
		const pending = this.#pending.get(message.id);
		if (pending === undefined) return;
		this.#pending.delete(message.id);
		clearTimeout(pending.timer);
		if (message.error === undefined) pending.resolve(message.result ?? {});
		else pending.reject(new Error(`browser: ${pending.method}: ${message.error.message}`));
	}
}
