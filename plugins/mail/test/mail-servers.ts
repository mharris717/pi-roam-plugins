// Stand-in IMAP and SMTP servers on this machine, as little of each protocol as the plugin's clients speak, scripted by
// a test: what a refusal or a connection lost at a given moment does can't be had from a real server on demand.

import { once } from "node:events";
import { createServer, type Server, type Socket } from "node:net";

/** The lines of a socket, and whole counts of bytes between them. */
class Lines {
	#held = Buffer.alloc(0);
	#wake: (() => void) | undefined;
	#ended = false;
	constructor(socket: Socket) {
		socket.on("data", (data) => {
			this.#held = Buffer.concat([this.#held, data]);
			this.#wake?.();
		});
		const end = () => {
			this.#ended = true;
			this.#wake?.();
		};
		socket.on("close", end);
		socket.on("error", end);
	}
	/** The next `size` bytes. */
	async bytes(size: number): Promise<Buffer> {
		while (this.#held.length < size && !this.#ended) {
			await new Promise<void>((resolve) => {
				this.#wake = resolve;
			});
		}
		const bytes = this.#held.subarray(0, size);
		this.#held = this.#held.subarray(size);
		return bytes;
	}
	/** The next line; `undefined` once the socket ended. */
	async line(): Promise<string | undefined> {
		for (;;) {
			const at = this.#held.indexOf("\r\n");
			if (at >= 0) {
				const line = this.#held.subarray(0, at).toString("utf8");
				this.#held = this.#held.subarray(at + 2);
				return line;
			}
			if (this.#ended) return undefined;
			await new Promise<void>((resolve) => {
				this.#wake = resolve;
			});
		}
	}
}

/** A server on a free port of this machine. */
export type LocalServer = { readonly port: number; close(): Promise<void> };

async function listening(server: Server): Promise<LocalServer> {
	const sockets = new Set<Socket>();
	server.on("connection", (socket) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	return {
		port: (server.address() as { port: number }).port,
		close: async () => {
			for (const socket of sockets) socket.destroy();
			server.close();
			await once(server, "close");
		},
	};
}

/** What a test's IMAP server holds; changed while it runs. */
export type ImapWorld = {
	password: string;
	validity: number;
	/** `lost`: the connection ends in the middle of its download; `"once"`: of its first. */
	mails: { uid: number; raw: Buffer; flags?: Set<string>; lost?: boolean | "once" }[];
	/** The drafts put in a folder, with the command that did. */
	saved?: { readonly command: string; readonly raw: string }[];
	/** Every command it got, without its tag; a literal follows its size after a `|`. */
	readonly commands: string[];
	/** Held before it answers a sign-in, when set. */
	gate?: Promise<void>;
	/** How it refuses every sign-in, when set: a `NO` or a `* BYE`. */
	refusal?: string;
};

export function imapServer(world: ImapWorld): Promise<LocalServer> {
	return listening(createServer((socket) => void serveImap(world, socket)));
}

async function serveImap(world: ImapWorld, socket: Socket): Promise<void> {
	const lines = new Lines(socket);
	const say = (line: string) => socket.write(`${line}\r\n`);
	say("* OK [CAPABILITY IMAP4rev1] ready");
	for (;;) {
		const line = await lines.line();
		if (line === undefined) return;
		const [tag, ...rest] = line.split(" ");
		let command = rest.join(" ");
		let literal = Buffer.alloc(0);
		for (let size = /\{(\d+)\}$/.exec(command)?.[1]; size !== undefined; size = /\{(\d+)\}$/.exec(command)?.[1]) {
			say("+ go on");
			literal = Buffer.from(await lines.bytes(Number(size)));
			command += rest[0] === "APPEND" ? "" : `|${literal}`;
			const more = (await lines.line()) ?? "";
			if (rest[0] === "APPEND") break;
			command += more;
		}
		world.commands.push(command);
		const name = rest[0]?.toUpperCase() === "UID" ? `UID ${rest[1]?.toUpperCase()}` : rest[0]?.toUpperCase();
		switch (name) {
			case "CAPABILITY":
				say("* CAPABILITY IMAP4rev1 MOVE UIDPLUS");
				break;
			case "LOGIN":
				await world.gate;
				if (world.refusal !== undefined) {
					say(world.refusal.startsWith("*") ? world.refusal : `${tag} ${world.refusal}`);
					continue;
				}
				if (!command.includes(world.password)) {
					say(`${tag} NO [AUTHENTICATIONFAILED] Wrong user name or password`);
					continue;
				}
				break;
			case "LIST":
				say('* LIST (\\HasNoChildren) "/" INBOX');
				say('* LIST (\\Drafts) "/" "Entw&APw-rfe"');
				say('* LIST (\\Noselect) "/" "Shared"');
				say('* LIST () "/" "Archive"');
				break;
			case "APPEND":
				world.saved = [
					...(world.saved ?? []),
					{ command: command.replace(/ \{\d+\}$/, ""), raw: literal.toString("utf8").replaceAll("\r\n", "\n") },
				];
				break;
			case "UID SEARCH": {
				// The UIDs a page asks for, and nothing else of the conditions.
				const upTo = Number(/\bUID 1:(\d+)/.exec(command.slice(10))?.[1] ?? Number.MAX_SAFE_INTEGER);
				say(`* SEARCH ${world.mails.flatMap(({ uid }) => (uid <= upTo ? [uid] : [])).join(" ")}`);
				break;
			}
			case "UID STORE": {
				const [, , set = "", how = "", flag = ""] = rest;
				for (const mail of world.mails.filter(({ uid }) => set.split(",").includes(String(uid)))) {
					mail.flags ??= new Set();
					if (how.startsWith("+")) mail.flags.add(flag.slice(1, -1));
					else mail.flags.delete(flag.slice(1, -1));
				}
				break;
			}
			case "UID MOVE": {
				const uids = (rest[2] ?? "").split(",").map(Number);
				if (world.mails.some(({ uid, lost }) => lost && uids.includes(uid))) {
					say(`${tag} NO that one stays`);
					continue;
				}
				world.mails = world.mails.filter(({ uid }) => !uids.includes(uid));
				say(`* OK [COPYUID ${world.validity} ${uids.join(",")} ${uids.map((uid) => uid + 100).join(",")}] moved`);
				break;
			}
			case "SELECT":
			case "EXAMINE":
				say(`* ${world.mails.length} EXISTS`);
				say(`* OK [UIDVALIDITY ${world.validity}] UIDs valid`);
				say(`* OK [UIDNEXT ${Math.max(0, ...world.mails.map(({ uid }) => uid)) + 1}] Predicted next UID`);
				say(`${tag} OK [READ-ONLY] EXAMINE completed`);
				continue;
			case "FETCH":
			case "UID FETCH":
				for (const [at, mail] of world.mails.entries()) {
					const number = name === "FETCH" ? at + 1 : mail.uid;
					const set = rest[name === "FETCH" ? 1 : 2]!;
					const [from, to] = set.split(",").includes(String(number)) ? [number, number] : set.split(":");
					// `n:*` names the last message, whatever n is.
					const last = to === "*" && at === world.mails.length - 1;
					if (!last && (number < Number(from) || (to !== "*" && number > Number(to ?? from)))) continue;
					const head = `* ${at + 1} FETCH (UID ${mail.uid}`;
					const about = `RFC822.SIZE ${mail.raw.length} INTERNALDATE "05-Oct-2026 10:0${mail.uid % 10}:00 +0000"`;
					if (command.includes("HEADER.FIELDS")) {
						const fields = mail.raw.toString("latin1").split("\r\n\r\n")[0]!.split("\r\n");
						const text = `${fields.filter((line) => /^(From|Subject|Date):/.test(line)).join("\r\n")}\r\n\r\n`;
						say(
							`${head} FLAGS (${[...(mail.flags ?? [])].join(" ")}) ${about}`.concat(
								` BODY[HEADER.FIELDS (FROM SUBJECT DATE)] {${text.length}}`,
							),
						);
						socket.write(Buffer.from(text, "latin1"));
						say(")");
					} else if (command.includes("BODY")) {
						say(`${head} BODY[] {${mail.raw.length}}`);
						if (mail.lost) {
							if (mail.lost === "once") mail.lost = false;
							socket.end(mail.raw.subarray(0, 10));
							return;
						}
						socket.write(mail.raw);
						say(")");
					} else {
						say(`${head} ${about})`);
					}
				}
				break;
			case "LOGOUT":
				say("* BYE");
				say(`${tag} OK bye`);
				socket.end();
				return;
			default:
				break;
		}
		say(`${tag} OK done`);
	}
}

/** What a test's SMTP server does with a message, and the ones it took. */
export type SmtpWorld = {
	/** `lost`: takes the message whole and closes the connection without a word. */
	mode: "take" | "refuse" | "lost";
	readonly taken: { readonly to: string[]; readonly text: string }[];
	/** Recipients it refuses. */
	unknown?: string;
	/** Held before it answers for a message, when set. */
	gate?: Promise<void>;
};

export function smtpServer(world: SmtpWorld): Promise<LocalServer> {
	return listening(createServer((socket) => void serveSmtp(world, socket)));
}

async function serveSmtp(world: SmtpWorld, socket: Socket): Promise<void> {
	const lines = new Lines(socket);
	const say = (line: string) => socket.write(`${line}\r\n`);
	say("220 test ESMTP");
	let to: string[] = [];
	for (;;) {
		const line = await lines.line();
		if (line === undefined) return;
		const upper = line.toUpperCase();
		if (upper.startsWith("RCPT TO:")) {
			const address = line.slice(line.indexOf("<") + 1, line.indexOf(">"));
			if (address === world.unknown) {
				say("550 No such user");
				continue;
			}
			to.push(address);
			say("250 ok");
		} else if (upper === "DATA") {
			say("354 go on");
			const text: string[] = [];
			for (let next = await lines.line(); next !== undefined && next !== "."; next = await lines.line())
				text.push(next);
			await world.gate;
			if (world.mode === "refuse") {
				say("554 Message refused as spam");
				continue;
			}
			world.taken.push({ to, text: text.join("\n") });
			to = [];
			if (world.mode === "lost") {
				socket.destroy();
				return;
			}
			say("250 queued");
		} else if (upper.startsWith("EHLO")) {
			say("250-test");
			say("250 AUTH PLAIN");
		} else if (upper.startsWith("AUTH PLAIN")) {
			say("235 signed in");
		} else if (upper === "QUIT") {
			say("221 bye");
			socket.end();
			return;
		} else {
			say("250 ok");
		}
	}
}

/** A message as text, its lines as mail writes them. */
export function mailOf(headers: Record<string, string>, body: string): Buffer {
	const head = Object.entries(headers).map(([name, value]) => `${name}: ${value}`);
	return Buffer.from([...head, "", ...body.split("\n")].join("\r\n"));
}
