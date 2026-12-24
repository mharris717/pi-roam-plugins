// One-time tickets for the plugin's sockets: a call hands one out (its caller admitted, its access followed), and the
// socket the page opens next takes it. In memory only: a restart has the page ask again.

import { randomBytes } from "node:crypto";

/** How long a ticket waits for its socket: as long as the signed address it is part of. */
const KEPT_MS = 60_000;

/** The tickets waiting for their socket, each with what it lets in. */
export class Tickets<T> {
	readonly #waiting = new Map<string, { readonly value: T; readonly timer: ReturnType<typeof setTimeout> }>();

	/** A new ticket for `value`. */
	give(value: T): string {
		const ticket = randomBytes(24).toString("base64url");
		const timer = setTimeout(() => this.#waiting.delete(ticket), KEPT_MS);
		timer.unref();
		this.#waiting.set(ticket, { value, timer });
		return ticket;
	}

	/** What `ticket` lets in, once; none when it is unknown, used or too old. */
	take(ticket: string | undefined): T | undefined {
		const entry = this.#waiting.get(ticket ?? "");
		if (entry === undefined) return undefined;
		clearTimeout(entry.timer);
		this.#waiting.delete(ticket!);
		return entry.value;
	}
}
