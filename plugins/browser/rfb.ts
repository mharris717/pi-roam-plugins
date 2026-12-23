// The remote framebuffer protocol (RFB, RFC 6143) as far as the bridge speaks it. To the display it is a viewer:
// it agrees on a version and signs in, with the display's password when it asks for one, so the password never reaches
// a page. To the page's viewer it is a server that asks for no sign-in. From then on the display's bytes pass as they
// are, and the page's messages pass whole, those that would change the display only while their person may control it.

import { createCipheriv } from "node:crypto";
import type { DisplayReason } from "./own.ts";

/** Why a display was not reached: `reason` names the words for it. */
export class DisplayError extends Error {
	readonly reason: DisplayReason;
	constructor(reason: DisplayReason) {
		super(`browser: ${reason}`);
		this.reason = reason;
	}
}

/** Bytes as they arrive, taken in the lengths the protocol names. */
export class Bytes {
	#kept: Buffer = Buffer.alloc(0);
	#wanted: { readonly size: number; resolve(bytes: Buffer): void; reject(error: Error): void } | undefined;
	#failed: Error | undefined;

	push(chunk: Buffer): void {
		this.#kept = this.#kept.length === 0 ? chunk : Buffer.concat([this.#kept, chunk]);
		this.#serve();
	}

	/** The other end closed: whoever waits, or takes more than arrived, gets `error`. */
	fail(error: Error): void {
		this.#failed ??= error;
		this.#serve();
	}

	/** The next `size` bytes. One taker at a time. */
	take(size: number): Promise<Buffer> {
		return new Promise((resolve, reject) => {
			this.#wanted = { size, resolve, reject };
			this.#serve();
		});
	}

	/** All that arrived and nobody took. */
	rest(): Buffer {
		const rest = this.#kept;
		this.#kept = Buffer.alloc(0);
		return rest;
	}

	#serve(): void {
		const wanted = this.#wanted;
		if (wanted === undefined) return;
		if (this.#kept.length >= wanted.size) {
			this.#wanted = undefined;
			const taken = this.#kept.subarray(0, wanted.size);
			this.#kept = this.#kept.subarray(wanted.size);
			wanted.resolve(taken);
		} else if (this.#failed !== undefined) {
			this.#wanted = undefined;
			wanted.reject(this.#failed);
		}
	}
}

const NONE = 1;
const VNC = 2;

/** Signs in to the display behind `from` and `send`, up to where a viewer would say how it shares the display. */
export async function signInToDisplay(
	from: Bytes,
	send: (bytes: Buffer) => void,
	password: () => Promise<Buffer> | undefined,
): Promise<void> {
	const version = /^RFB (\d{3})\.(\d{3})\n$/.exec((await from.take(12)).toString("latin1"));
	if (version === null) throw new DisplayError("displayNotVnc");
	// The three versions the protocol has: anything newer (Apple's 3.889) speaks 3.8, anything between them 3.3.
	const minor = Number(version[1]) > 3 || Number(version[2]) >= 8 ? 8 : Number(version[2]) === 7 ? 7 : 3;
	send(Buffer.from(`RFB 003.00${minor}\n`, "latin1"));
	let offered: readonly number[];
	if (minor === 3) offered = [(await from.take(4)).readUInt32BE()];
	else offered = [...(await from.take((await from.take(1))[0]!))];
	// None offered at all is the display turning the connection away.
	if (offered.length === 0 || offered[0] === 0) throw new DisplayError("displayUnreachable");
	const secret = password();
	const type = offered.includes(VNC) && secret !== undefined ? VNC : offered.includes(NONE) ? NONE : undefined;
	if (type === undefined) {
		throw new DisplayError(offered.includes(VNC) ? "displayNeedsPassword" : "displayNoSecurity");
	}
	if (minor !== 3) send(Buffer.from([type]));
	if (type === VNC) send(vncAnswer(await from.take(16), await secret!));
	// Before 3.8 a sign-in that asks for nothing has no result.
	if (type === NONE && minor !== 8) return;
	if ((await from.take(4)).readUInt32BE() !== 0) {
		throw new DisplayError(type === VNC ? "displayBadPassword" : "displayUnreachable");
	}
}

/** The answer to a VNC sign-in's `challenge`: it encrypted (DES) with the password's first eight bytes, bits mirrored. */
export function vncAnswer(challenge: Buffer, password: Buffer): Buffer {
	const key = Buffer.alloc(8);
	for (let i = 0; i < 8; i++) key[i] = mirrored(password[i] ?? 0);
	// Three times the same key is plain DES, which OpenSSL no longer offers by itself.
	const cipher = createCipheriv("des-ede3-ecb", Buffer.concat([key, key, key]), null);
	cipher.setAutoPadding(false);
	return Buffer.concat([cipher.update(challenge), cipher.final()]);
}

function mirrored(byte: number): number {
	let out = 0;
	for (let bit = 0; bit < 8; bit++) if ((byte & (1 << bit)) !== 0) out |= 0x80 >> bit;
	return out;
}

/** Lets the page's viewer in without a sign-in: the page's own already checked it. */
export async function admitViewer(from: Bytes, send: (bytes: Buffer) => void): Promise<void> {
	send(Buffer.from("RFB 003.008\n", "latin1"));
	await from.take(12);
	send(Buffer.from([1, NONE]));
	await from.take(1);
	send(Buffer.alloc(4));
	// Whether it would share the display: the bridge always does, so nobody's viewer ends another's.
	await from.take(1);
}

/** The largest clipboard text a viewer may send. */
const CLIPBOARD_MAX = 1024 * 1024;

/** The viewer's messages with a fixed length. */
const FIXED: Readonly<Record<number, number>> = { 0: 20, 3: 10, 4: 8, 5: 6, 150: 10, 250: 4, 255: 12 };

/** The viewer's messages that change the display: keys, pointer, clipboard, its size, a restart of its machine. */
const CHANGES: ReadonlySet<number> = new Set([4, 5, 6, 250, 251, 255]);

/** The viewer's messages, cut into whole ones and sifted. */
export class ViewerMessages {
	#kept: Buffer = Buffer.alloc(0);

	/**
	 * The messages `chunk` completes, those that change the display only while `controls`; throws at one the protocol
	 * doesn't have, as nothing after it can be told apart.
	 */
	push(chunk: Buffer, controls: boolean): Buffer[] {
		this.#kept = this.#kept.length === 0 ? chunk : Buffer.concat([this.#kept, chunk]);
		const passed: Buffer[] = [];
		for (;;) {
			const size = sizeOf(this.#kept);
			if (size === undefined || this.#kept.length < size) return passed;
			const message = this.#kept.subarray(0, size);
			this.#kept = this.#kept.subarray(size);
			if (controls || !CHANGES.has(message[0]!)) passed.push(message);
		}
	}
}

/** The length of the message `bytes` starts with; none while too little of it arrived to tell. */
function sizeOf(bytes: Buffer): number | undefined {
	if (bytes.length === 0) return undefined;
	const type = bytes[0]!;
	const fixed = FIXED[type];
	if (fixed !== undefined) return fixed;
	switch (type) {
		case 2:
			return bytes.length < 4 ? undefined : 4 + 4 * bytes.readUInt16BE(2);
		case 6: {
			if (bytes.length < 8) return undefined;
			// Below zero: the extended clipboard, as long as it says without the sign.
			const length = Math.abs(bytes.readInt32BE(4));
			if (length > CLIPBOARD_MAX) throw new Error("browser: too much clipboard text");
			return 8 + length;
		}
		case 248:
			return bytes.length < 9 ? undefined : 9 + bytes[8]!;
		case 251:
			return bytes.length < 8 ? undefined : 8 + 16 * bytes[6]!;
		default:
			throw new Error(`browser: a viewer's message of an unknown type (${type})`);
	}
}
