// The page's end of a managed browser's live view, kept connected: a fresh address per attempt, a silent socket
// replaced (the server pings an idle one), and an address refused for good said once and never asked again.

import {
	type ConnectionState,
	type Context,
	isChordError,
	keepConnected,
	type LoopEnvironment,
	type LoopLink,
	type SocketEvents,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { Action } from "@earendil-works/pi-roam/v1/web";
import { PING_MS, type WatchInput, type WatchMessage } from "./own.ts";

/** What the live view hears of its socket. */
export type WatchEvents = {
	/** A picture of the shown tab: a JPEG. */
	readonly onFrame: (jpeg: ArrayBuffer) => void;
	/** No tab is shown. */
	readonly onBlank: () => void;
	readonly onState: (state: ConnectionState) => void;
	readonly onRefused: (error: unknown) => void;
};

/** A socket silent this long missed three of the server's pings. */
const SILENCE_MS = 3 * PING_MS;

/** The refusals no new attempt changes; the plugin restarting (`unavailable`) or a lost link is tried again. */
const FINAL: ReadonlySet<string> = new Set(["forbidden", "gone", "invalid"]);

type Address = { readonly url: string } | { readonly refused: unknown };

/** One live view's socket, connected until `stop`. */
export class WatchSocket {
	readonly #address: (context: Context) => Promise<{ readonly url: string }>;
	readonly #runOf: () => Action["overlap"];
	readonly #events: WatchEvents;
	readonly #loop: { stop(): void };
	#socket: WebSocket | undefined;
	#refused = false;

	/** `address` is asked through the view's latest run, `runOf()`, at each attempt. */
	constructor(
		address: (context: Context) => Promise<{ readonly url: string }>,
		runOf: () => Action["overlap"],
		events: WatchEvents,
	) {
		this.#address = address;
		this.#runOf = runOf;
		this.#events = events;
		this.#loop = keepConnected({
			open: (loop) => this.#open(loop),
			onState: events.onState,
			canRetry: async () => !this.#refused,
			environment: pageEnvironment(),
		});
	}

	stop(): void {
		this.#loop.stop();
	}

	/** Sends what the person did; nothing while no socket is open. */
	send(input: WatchInput): void {
		if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(input));
	}

	#open(loop: SocketEvents): LoopLink {
		const listeners: (() => void)[] = [];
		const abort = new AbortController();
		let socket: WebSocket | undefined;
		let silence: ReturnType<typeof setTimeout> | undefined;
		const end = () => {
			if (abort.signal.aborted) return;
			abort.abort();
			clearTimeout(silence);
			socket?.close();
			if (this.#socket === socket) this.#socket = undefined;
			for (const listener of listeners) listener();
		};
		const heard = () => {
			loop.received();
			clearTimeout(silence);
			silence = setTimeout(end, SILENCE_MS);
		};
		void this.#runOf()(async (ctx): Promise<Address> => {
			try {
				return await this.#address(withAbortSignal(abort.signal, ctx));
			} catch (error) {
				if (isChordError(error) && FINAL.has(error.code)) return { refused: error };
				throw error;
			}
		}).then((answer) => {
			if (abort.signal.aborted) return;
			if (answer.kind === "failed") return end();
			if ("refused" in answer.value) {
				this.#refused = true;
				this.#events.onRefused(answer.value.refused);
				return end();
			}
			socket = new WebSocket(socketUrl(answer.value.url, location));
			socket.binaryType = "arraybuffer";
			socket.onopen = () => {
				if (abort.signal.aborted) return;
				this.#socket = socket;
				loop.opened();
				heard();
			};
			socket.onmessage = ({ data }) => {
				if (abort.signal.aborted) return;
				heard();
				if (data instanceof ArrayBuffer) this.#events.onFrame(data);
				// The server's text frames are its JSON messages (`own.ts`).
				else if ((JSON.parse(String(data)) as WatchMessage).type === "blank") this.#events.onBlank();
			};
			socket.onclose = end;
		});
		return {
			onClose: (listener) => {
				if (abort.signal.aborted) listener();
				else listeners.push(listener);
			},
			close: end,
		};
	}
}

/** The socket's address for `url` as the server answers it: a path of the page's own origin, or a whole address. */
export function socketUrl(url: string, page: { readonly href: string }): string {
	return new URL(url, page.href).href.replace(/^http/, "ws");
}

/** The page's clock, and the wakes that mean it may have been away. */
function pageEnvironment(): LoopEnvironment {
	return {
		now: () => Date.now(),
		after: (ms, callback) => {
			const timer = setTimeout(callback, ms);
			return () => clearTimeout(timer);
		},
		online: () => navigator.onLine,
		onWake: (listener) => {
			const visible = () => {
				if (document.visibilityState === "visible") listener();
			};
			window.addEventListener("online", listener);
			window.addEventListener("pageshow", listener);
			document.addEventListener("visibilitychange", visible);
			return () => {
				window.removeEventListener("online", listener);
				window.removeEventListener("pageshow", listener);
				document.removeEventListener("visibilitychange", visible);
			};
		},
	};
}
