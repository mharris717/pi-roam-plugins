// The IMAP (RFC 9051, and RFC 3501's servers) this plugin speaks: signing in, folders, searching, fetching unmarked,
// and what a person or an agent asks for by name: flags, moves and a draft put in a folder. It deletes nothing: where a
// server can't move, a message goes only after its copy is made. Written here because Pi's build refuses the clients on
// npm (a plugin's script has no dynamic import), and this little is all that a mailbox needs.

import { once } from "node:events";
import { connect as connectTcp, isIP, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";
import { SignInRefused } from "./account.ts";
import type { ImapSettings } from "./contract.ts";

const CONNECT_MS = 20_000;
const IDLE_MS = 60_000;

/** The longest line without its literals: a search of a folder of a million messages answers in one. */
const LINE_MAX = 8 * 1024 * 1024;

/** One response: its text, each literal in it as `{<index>}`, and the literals. */
type Response = { readonly text: string; readonly literals: readonly Buffer[] };

/** What a folder opened says of itself. */
export type Folder = { readonly exists: number; readonly validity: string };

/** A message's head as a fetch answers it. */
export type Head = { readonly uid: number; readonly size: number; readonly receivedAt: number | undefined };

/** A message as a search lists it: `head` is its From, Subject and Date header as the server has it. */
export type Listed = Head & { readonly flags: ReadonlySet<string>; readonly head: Buffer };

/** A folder and its attributes (`\\Drafts`), lower case. */
export type ListedFolder = { readonly path: string; readonly attributes: ReadonlySet<string> };

/** A piece of a command: its text, or a value sent as a literal (any bytes). */
export type Piece = string | { readonly literal: string | Buffer };

/** The refusal of a command, in the server's words. */
export class ImapRefusal extends Error {
	/** The response code (RFC 5530), such as `AUTHENTICATIONFAILED`; `""`: none. */
	readonly code: string;
	constructor(text: string) {
		super(wordsOf(text));
		this.code = /^(?:\S+ )?(?:NO|BAD|BYE) \[([A-Z-]+)/i.exec(text)?.[1]?.toUpperCase() ?? "";
	}
}

/** A connection to an IMAP server, one command at a time. */
export class ImapClient {
	#socket: Socket;
	readonly #literalMax: number;
	#chunks: Buffer[] = [];
	#size = 0;
	#wake: (() => void) | undefined;
	#failure: Error | undefined;
	#tag = 0;
	#capabilities = new Set<string>();

	private constructor(socket: Socket, literalMax: number) {
		this.#socket = socket;
		this.#literalMax = literalMax;
		this.#listen(socket);
	}

	/** Connects to `settings`' server and signs in. */
	static async signIn(
		settings: ImapSettings,
		password: string,
		literalMax: number,
		signal: AbortSignal | undefined,
	): Promise<ImapClient> {
		const { host, port, security, user } = settings;
		const socket = security === "tls" ? connectTls({ port, ...tlsTo(host) }) : connectTcp({ host: bare(host), port });
		const client = new ImapClient(socket, literalMax);
		const abort = () => client.#fail(new Error("The connection was ended"));
		signal?.addEventListener("abort", abort, { once: true });
		socket.once("close", () => signal?.removeEventListener("abort", abort));
		try {
			signal?.throwIfAborted();
			await client.#greeting(security === "tls" ? "secureConnect" : "connect");
			if (security === "starttls") await client.#startTls(host);
			await client.#readCapabilities();
			await client.#authenticate(user, password).catch((error: unknown) => {
				// Some refusals are of the moment (RFC 5530), not of the password.
				if (!(error instanceof ImapRefusal) || error.code === "UNAVAILABLE" || error.code === "INUSE") throw error;
				throw new SignInRefused(error.message);
			});
			// Servers name most of what they can do only to whoever signed in.
			await client.#readCapabilities();
			return client;
		} catch (error) {
			client.close();
			throw error;
		}
	}

	/** Opens `folder`, read-only unless it is `to` change. */
	async open(folder: string, to: "read" | "change" = "read"): Promise<Folder> {
		const answers = await this.#command(`${to === "read" ? "EXAMINE" : "SELECT"} ${quoted(encodeFolder(folder))}`);
		let exists = 0;
		let validity = "";
		for (const { text } of answers) {
			exists = Number(/^\* (\d+) EXISTS/i.exec(text)?.[1] ?? exists);
			validity = /\[UIDVALIDITY (\d+)\]/i.exec(text)?.[1] ?? validity;
		}
		if (validity === "") throw new Error("The server gives this folder no lasting message numbers");
		return { exists, validity };
	}

	/** The heads of the last `count` messages of the open folder, which holds `exists`. */
	newest({ exists }: Folder, count: number): Promise<Head[]> {
		if (exists === 0) return Promise.resolve([]);
		return this.#heads(`FETCH ${Math.max(1, exists - count + 1)}:${exists}`);
	}

	/** The heads of the open folder's messages after UID `uid`. */
	async since(uid: number): Promise<Head[]> {
		// `n:*` always names the last message, also one before n.
		return (await this.#heads(`UID FETCH ${uid + 1}:*`)).filter((head) => head.uid > uid);
	}

	/** The bytes of message `uid`, unmarked (PEEK); `undefined` when it is gone. */
	async body(uid: number): Promise<Buffer | undefined> {
		for (const response of await this.#command(`UID FETCH ${uid} (UID BODY.PEEK[])`)) {
			if (uidOf(response) !== uid) continue;
			const body = partOf(response);
			if (body !== undefined) return body;
		}
		return undefined;
	}

	/** The folders a person can open. */
	async folders(): Promise<ListedFolder[]> {
		const special = this.#capabilities.has("SPECIAL-USE") && this.#capabilities.has("LIST-EXTENDED");
		const folders: ListedFolder[] = [];
		for (const { text, literals } of await this.#command(`LIST "" "*"${special ? " RETURN (SPECIAL-USE)" : ""}`)) {
			const [, listed, name] = /^\* LIST \(([^)]*)\) (?:"(?:[^"\\]|\\.)*"|NIL) (.+)$/i.exec(text) ?? [];
			if (listed === undefined || name === undefined) continue;
			const attributes = new Set(listed.toLowerCase().split(/\s+/).filter(Boolean));
			if (attributes.has("\\noselect") || attributes.has("\\nonexistent")) continue;
			const literal = /^\{(\d+)\}$/.exec(name)?.[1];
			const path =
				literal !== undefined
					? literals[Number(literal)]!.toString("utf8")
					: name.replace(/^"(.*)"$/, "$1").replace(/\\(.)/g, "$1");
			folders.push({ path: decodeFolder(path), attributes });
		}
		return folders;
	}

	/** The UIDs in the open folder that meet every one of `criteria`, the highest first. */
	async search(criteria: readonly Piece[]): Promise<number[]> {
		const wide = criteria.some((piece) => typeof piece !== "string");
		const uids: number[] = [];
		for (const { text } of await this.#pieces([`UID SEARCH${wide ? " CHARSET UTF-8" : ""}`, ...criteria])) {
			const found = /^\* SEARCH\b(.*)$/i.exec(text)?.[1];
			for (const uid of (found ?? "").match(/\d+/g) ?? []) uids.push(Number(uid));
		}
		return uids.sort((a, b) => b - a);
	}

	/** Messages `uids` as a list shows them, in that order, unmarked; one that is gone is left out. */
	async list(uids: readonly number[]): Promise<Listed[]> {
		if (uids.length === 0) return [];
		const found = new Map<number, Listed>();
		const items = "(UID FLAGS RFC822.SIZE INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])";
		for (const response of await this.#command(`UID FETCH ${uids.join(",")} ${items}`)) {
			const uid = uidOf(response);
			if (uid === undefined) continue;
			const flags = /\bFLAGS \(([^)]*)\)/i.exec(response.text)?.[1] ?? "";
			found.set(uid, {
				...headOf(uid, response.text),
				flags: new Set(flags.toLowerCase().split(/\s+/).filter(Boolean)),
				head: partOf(response) ?? Buffer.alloc(0),
			});
		}
		return uids.flatMap((uid) => found.get(uid) ?? []);
	}

	/** Sets or takes away `flag` on messages `uids` of the folder opened to change. */
	async flag(uids: readonly number[], flag: "\\Seen" | "\\Flagged", on: boolean): Promise<void> {
		await this.#command(`UID STORE ${uids.join(",")} ${on ? "+" : "-"}FLAGS.SILENT (${flag})`);
	}

	/** Moves messages `uids` of the folder opened to change to `folder`; where each is now, as far as the server says. */
	async move(uids: readonly number[], folder: string): Promise<{ validity: string; to: Map<number, number> }> {
		const [set, into] = [uids.join(","), quoted(encodeFolder(folder))];
		if (this.#capabilities.has("MOVE")) return copied(await this.#command(`UID MOVE ${set} ${into}`));
		// Without UIDPLUS, EXPUNGE would also remove what other programs marked as deleted.
		if (!this.#capabilities.has("UIDPLUS")) throw new Error("This server can't move messages safely");
		const answers = await this.#command(`UID COPY ${set} ${into}`);
		await this.#command(`UID STORE ${set} +FLAGS.SILENT (\\Deleted)`);
		await this.#command(`UID EXPUNGE ${set}`);
		return copied(answers);
	}

	/** Puts message `raw` in `folder` as a draft. */
	async appendDraft(folder: string, raw: Buffer): Promise<void> {
		await this.#pieces([`APPEND ${quoted(encodeFolder(folder))} (\\Draft \\Seen)`, { literal: raw }]);
	}

	/** Says goodbye and closes. */
	async end(): Promise<void> {
		await this.#command("LOGOUT").catch(() => {});
		this.close();
	}

	close(): void {
		this.#fail(new Error("The connection is closed"));
	}

	async #heads(fetch: string): Promise<Head[]> {
		const heads: Head[] = [];
		for (const { text } of await this.#command(`${fetch} (UID RFC822.SIZE INTERNALDATE)`)) {
			const uid = uidOf({ text });
			if (uid !== undefined) heads.push(headOf(uid, text));
		}
		return heads.sort((a, b) => a.uid - b.uid);
	}

	async #greeting(connected: "connect" | "secureConnect"): Promise<void> {
		const timer = setTimeout(() => this.#fail(new Error("The server did not answer in time")), CONNECT_MS);
		try {
			await Promise.race([once(this.#socket, connected), this.#failed()]);
			const { text } = await this.#response();
			if (!/^\* OK\b/i.test(text)) throw new ImapRefusal(text);
		} finally {
			clearTimeout(timer);
		}
	}

	async #startTls(host: string): Promise<void> {
		await this.#command("STARTTLS");
		// Bytes sent ahead of the handshake came in the clear, from whoever sits between: never read as the server's.
		if (this.#size > 0) throw new Error("The server sent data before encryption began");
		const plain = this.#socket;
		plain.removeAllListeners("data");
		plain.removeAllListeners("timeout");
		const secure = connectTls({ socket: plain, ...tlsTo(host) });
		this.#socket = secure;
		this.#listen(secure);
		await Promise.race([once(secure, "secureConnect"), this.#failed()]);
	}

	async #readCapabilities(): Promise<void> {
		for (const { text } of await this.#command("CAPABILITY")) {
			const listed = /^\* CAPABILITY (.*)$/i.exec(text)?.[1];
			if (listed !== undefined) this.#capabilities = new Set(listed.toUpperCase().split(/\s+/));
		}
	}

	async #authenticate(user: string, password: string): Promise<void> {
		if (this.#capabilities.has("AUTH=PLAIN")) {
			const answer = Buffer.from(`\0${user}\0${password}`).toString("base64");
			await this.#command("AUTHENTICATE PLAIN", [answer]);
			return;
		}
		if (this.#capabilities.has("LOGINDISABLED")) throw new Error("The server takes no password on this connection");
		if (/^[\x20-\x7e]*$/.test(user + password)) await this.#command(`LOGIN ${quoted(user)} ${quoted(password)}`);
		else {
			const [name, secret] = [Buffer.from(user), Buffer.from(password)];
			// Each literal goes once the server asks for it.
			await this.#command(`LOGIN {${name.length}}`, [`${user} {${secret.length}}`, password]);
		}
	}

	/** Runs the command that `pieces` make, spaces between them, each literal once the server asks for it. */
	#pieces(pieces: readonly Piece[]): Promise<Response[]> {
		const lines: Buffer[] = [];
		let line: Buffer = Buffer.alloc(0);
		for (const [index, piece] of pieces.entries()) {
			const space = index === 0 ? "" : " ";
			if (typeof piece === "string") line = Buffer.concat([line, Buffer.from(space + piece)]);
			else {
				const bytes = Buffer.from(piece.literal as string);
				lines.push(Buffer.concat([line, Buffer.from(`${space}{${bytes.length}}`)]));
				line = bytes;
			}
		}
		const [first, ...more] = [...lines, line];
		return this.#command(first!.toString("utf8"), more);
	}

	/**
	 * Runs `command`, handing a piece of `more` over each time the server asks to go on; its answers, the one that ends
	 * it last. A NO or BAD throws the server's words.
	 */
	async #command(command: string, more: readonly (string | Buffer)[] = []): Promise<Response[]> {
		if (this.#failure !== undefined) throw this.#failure;
		this.#tag += 1;
		const tag = `A${this.#tag}`;
		const left = [...more];
		this.#socket.write(`${tag} ${command}\r\n`);
		const answers: Response[] = [];
		for (;;) {
			const response = await this.#response();
			const { text } = response;
			if (text.startsWith("+")) {
				// Asked for more than there is: an empty line ends the exchange, and the server says why.
				this.#socket.write(Buffer.concat([Buffer.from((left.shift() ?? "") as string), CRLF]));
			} else if (text.startsWith(`${tag} `)) {
				const said = text.slice(tag.length + 1);
				if (/^OK\b/i.test(said)) return [...answers, { text: said, literals: [] }];
				throw new ImapRefusal(said);
			} else if (/^\* BYE\b/i.test(text) && command !== "LOGOUT") {
				throw new ImapRefusal(text);
			} else answers.push(response);
		}
	}

	/** The next response, its literals read whole. */
	async #response(): Promise<Response> {
		const literals: Buffer[] = [];
		let text = "";
		for (;;) {
			const line = (await this.#line()).toString("utf8");
			const size = /\{(\d+)\}$/.exec(line)?.[1];
			if (size === undefined) return { text: text + line, literals };
			if (Number(size) > this.#literalMax) throw new Error("The server sent more than it said a message has");
			text += `${line.slice(0, -size.length - 2)}{${literals.length}}`;
			literals.push(await this.#take(Number(size)));
		}
	}

	/** The next line, without its end. */
	async #line(): Promise<Buffer> {
		let searched = 0;
		for (;;) {
			const held = this.#held();
			const at = held.indexOf("\r\n", Math.max(0, searched - 1));
			if (at >= 0) {
				const line = await this.#take(at + 2);
				return line.subarray(0, at);
			}
			if (held.length > LINE_MAX) throw new Error("The server sent a line without an end");
			searched = held.length;
			await this.#more();
		}
	}

	/** The next `size` bytes. */
	async #take(size: number): Promise<Buffer> {
		while (this.#size < size) await this.#more();
		const held = this.#held();
		this.#chunks = [held.subarray(size)];
		this.#size = held.length - size;
		return held.subarray(0, size);
	}

	/** What came and was not read, as one buffer. */
	#held(): Buffer {
		if (this.#chunks.length !== 1) this.#chunks = [Buffer.concat(this.#chunks)];
		return this.#chunks[0]!;
	}

	/** Waits for more bytes; throws once the connection ended. */
	async #more(): Promise<void> {
		if (this.#failure !== undefined) throw this.#failure;
		await new Promise<void>((resolve) => {
			this.#wake = resolve;
		});
		if (this.#failure !== undefined) throw this.#failure;
	}

	/** Rejects once the connection failed: for a wait on something else than bytes. */
	async #failed(): Promise<never> {
		for (;;) await this.#more();
	}

	#listen(socket: Socket): void {
		socket.setTimeout(IDLE_MS, () => this.#fail(new Error("The server stopped answering")));
		socket.on("data", (chunk: Buffer) => {
			this.#chunks.push(chunk);
			this.#size += chunk.length;
			this.#wake?.();
		});
		socket.on("error", (error) => this.#fail(error));
		socket.on("close", () => this.#fail(new Error("The server closed the connection")));
	}

	#fail(error: Error): void {
		this.#failure ??= error;
		this.#socket.destroy();
		this.#wake?.();
	}
}

const CRLF = Buffer.from("\r\n");

/** The UID a FETCH answer names. */
function uidOf({ text }: Pick<Response, "text">): number | undefined {
	const uid = /^\* \d+ FETCH /i.test(text) ? /\bUID (\d+)/i.exec(text)?.[1] : undefined;
	return uid === undefined ? undefined : Number(uid);
}

/** The one BODY part a FETCH answer holds: a literal, or a short one in quotes. */
function partOf({ text, literals }: Response): Buffer | undefined {
	const [, literal, short] = /\bBODY\[[^\]]*\] (?:\{(\d+)\}|"((?:[^"\\]|\\.)*)")/i.exec(text) ?? [];
	if (literal !== undefined) return literals[Number(literal)];
	return short === undefined ? undefined : Buffer.from(short.replace(/\\(.)/g, "$1"), "latin1");
}

/** Message `uid`'s head from its FETCH answer. */
function headOf(uid: number, text: string): Head {
	return {
		uid,
		size: Number(/\bRFC822\.SIZE (\d+)/i.exec(text)?.[1] ?? 0),
		receivedAt: dateOf(/\bINTERNALDATE "([^"]*)"/i.exec(text)?.[1]),
	};
}

/** The UIDs that a set (`4,7:9`) names, in its order; at most a thousand. */
function uidsOf(set: string): number[] {
	const uids: number[] = [];
	for (const range of set.split(",")) {
		const [from = 0, to = from] = range.split(":").map(Number);
		for (let uid = Math.min(from, to); uid <= Math.max(from, to) && uids.length < 1_000; uid += 1) uids.push(uid);
	}
	return uids;
}

/** Where messages went, from the COPYUID a server with UIDPLUS answers. */
function copied(answers: readonly Response[]): { validity: string; to: Map<number, number> } {
	for (const { text } of answers) {
		const [, validity, from, to] = /\[COPYUID (\d+) ([\d,:]+) ([\d,:]+)\]/i.exec(text) ?? [];
		if (validity === undefined || from === undefined || to === undefined) continue;
		const targets = uidsOf(to);
		return { validity, to: new Map(uidsOf(from).map((uid, index) => [uid, targets[index] ?? 0])) };
	}
	return { validity: "", to: new Map() };
}

/** An IPv6 address without the brackets a URL writes it in. */
function bare(host: string): string {
	return host.replace(/^\[|\]$/g, "");
}

/** The TLS options for `host`: its certificate is checked against it. */
function tlsTo(host: string) {
	const name = bare(host);
	return { host: name, ...(isIP(name) === 0 ? { servername: name } : {}) };
}

/** A status line's words, without its tag, its status and its code. */
function wordsOf(text: string): string {
	return text.replace(/^(\* )?(OK|NO|BAD|BYE|PREAUTH)\s*/i, "").replace(/^\[[^\]]*\]\s*/, "") || "The server refused";
}

/** `text` as an IMAP quoted string; it holds no line end (a setting is one line). */
function quoted(text: string): string {
	return `"${text.replace(/[\r\n]/g, "").replace(/["\\]/g, "\\$&")}"`;
}

/** A folder's name as IMAP writes it (modified UTF-7, RFC 3501 5.1.3): "Entwürfe" as "Entw&APw-rfe". */
export function encodeFolder(name: string): string {
	return name.replace(/&|[^\x20-\x7e]+/g, (part) => {
		if (part === "&") return "&-";
		const wide = Buffer.from(part, "utf16le").swap16().toString("base64");
		return `&${wide.replace(/=+$/, "").replaceAll("/", ",")}-`;
	});
}

/** The name `encodeFolder` wrote as `text`; one sent in UTF-8 as it is. */
export function decodeFolder(text: string): string {
	return text.replace(/&([A-Za-z0-9+,]*)-/g, (_whole, wide: string) => {
		if (wide === "") return "&";
		const bytes = Buffer.from(wide.replaceAll(",", "/"), "base64");
		return bytes
			.subarray(0, bytes.length & ~1)
			.swap16()
			.toString("utf16le");
	});
}

/** An INTERNALDATE (`" 5-Oct-2026 10:00:00 +0200"`) as a moment. */
function dateOf(text: string | undefined): number | undefined {
	const at = Date.parse((text ?? "").trim().replace(/^(\d+)-(\w+)-(\d+)/, "$1 $2 $3"));
	return Number.isFinite(at) ? at : undefined;
}
