// The IMAP client's edges a well-behaved server doesn't show: what it does before encryption, with a password that is
// not ASCII, and with a server that stops half way.

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server, type Socket } from "node:net";
import { afterEach, it } from "node:test";
import type { ImapSettings } from "../contract.ts";
import { decodeFolder, encodeFolder, ImapClient } from "../imap-client.ts";

let server: Server | undefined;
afterEach(async () => {
	server?.close();
	server = undefined;
});

/** Serves `talk` to the next client; the settings that reach it. */
async function serving(talk: (socket: Socket) => void, security: ImapSettings["security"]): Promise<ImapSettings> {
	server = createServer((socket) => {
		socket.on("error", () => {});
		talk(socket);
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address() as { port: number };
	return { kind: "imap", host: "127.0.0.1", port, security, user: "zoë", folder: "INBOX", minutes: 0 };
}

/** Answers each command by its first word: the lines before its tagged OK. */
function answering(socket: Socket, greeting: string, answers: Record<string, string>, heard: string[]): void {
	socket.write(greeting);
	socket.on("data", (data) => {
		const line = data.toString();
		heard.push(line);
		const literal = /\{\d+\}\r\n$/.test(line);
		const [tag = "", name = ""] = line.trim().split(" ");
		if (literal) socket.write("+ go on\r\n");
		else if (/^A\d+$/.test(tag)) socket.write(`${answers[name] ?? ""}${tag} OK done\r\n`);
		else socket.write("A2 OK signed in\r\n");
	});
}

it("writes a folder's name as IMAP does", () => {
	assert.equal(encodeFolder("INBOX"), "INBOX");
	assert.equal(encodeFolder("Entwürfe"), "Entw&APw-rfe");
	assert.equal(encodeFolder("R&D"), "R&-D");
	assert.equal(encodeFolder("台北"), "&U,BTFw-");
	for (const name of ["INBOX", "Entwürfe", "R&D", "台北", "a & 😀"]) {
		assert.equal(decodeFolder(encodeFolder(name)), name);
	}
});

it("signs in with a name and password that are not ASCII", async () => {
	const heard: string[] = [];
	const settings = await serving((socket) => answering(socket, "* OK ready\r\n", {}, heard), "none");
	const client = await ImapClient.signIn(settings, "pässword", 100, undefined);
	client.close();
	assert.deepEqual(heard.slice(1, 4), ["A2 LOGIN {4}\r\n", "zoë {9}\r\n", "pässword\r\n"]);
});

it("sends no password where the server takes none, or where it can't encrypt", async () => {
	const heard: string[] = [];
	const none = await serving(
		(socket) =>
			answering(socket, "* OK ready\r\n", { CAPABILITY: "* CAPABILITY IMAP4rev1 LOGINDISABLED\r\n" }, heard),
		"none",
	);
	await assert.rejects(ImapClient.signIn(none, "secret", 100, undefined), /takes no password/);
	server?.close();
	const plain = await serving((socket) => {
		socket.write("* OK ready\r\n");
		socket.on("data", (data) => {
			heard.push(data.toString());
			socket.write(`${data.toString().split(" ")[0]} BAD unknown command\r\n`);
		});
	}, "starttls");
	await assert.rejects(ImapClient.signIn(plain, "secret", 100, undefined), /unknown command/);
	assert.ok(!heard.join("").includes("secret"));
});

it("refuses what was slipped in before encryption", async () => {
	const settings = await serving((socket) => {
		socket.write("* OK ready\r\n");
		socket.on("data", () => socket.write("A1 OK begin\r\n* CAPABILITY AUTH=PLAIN\r\n"));
	}, "starttls");
	await assert.rejects(ImapClient.signIn(settings, "secret", 100, undefined), /before encryption/);
});

it("ends with a reason when the server goes away, or sends more than it may", async () => {
	const gone = await serving((socket) => {
		socket.write("* OK ready\r\n");
		socket.once("data", () => socket.destroy());
	}, "none");
	await assert.rejects(ImapClient.signIn(gone, "secret", 100, undefined), /closed the connection|ECONNRESET/);
	server?.close();
	const flood = await serving((socket) => {
		socket.write("* OK ready\r\n");
		socket.once("data", () => socket.write("* X {5000000}\r\n"));
	}, "none");
	await assert.rejects(ImapClient.signIn(flood, "secret", 100, undefined), /sent more/);
});

it("moves only where it can do so without removing other mail", async () => {
	const heard: string[] = [];
	const can = async (capabilities: string, answers: Record<string, string> = {}) => {
		server?.close();
		heard.length = 0;
		const settings = await serving(
			(socket) =>
				answering(
					socket,
					"* OK ready\r\n",
					{ CAPABILITY: `* CAPABILITY IMAP4rev1 ${capabilities}\r\n`, ...answers },
					heard,
				),
			"none",
		);
		return ImapClient.signIn(settings, "secret", 100, undefined);
	};
	const plain = await can("");
	await assert.rejects(plain.move([4], "Archive"), /can't move/);
	plain.close();
	assert.ok(!heard.some((line) => /COPY|EXPUNGE/.test(line)));
	const plus = await can("UIDPLUS");
	assert.equal((await plus.move([4, 5], "Archive")).to.size, 0);
	plus.close();
	assert.deepEqual(
		heard.slice(-3).map((line) => line.trim().replace(/^A\d+ /, "")),
		['UID COPY 4,5 "Archive"', "UID STORE 4,5 +FLAGS.SILENT (\\Deleted)", "UID EXPUNGE 4,5"],
	);
	const move = await can("MOVE", { UID: "* OK [COPYUID 9 4:5 21:22] moved\r\n" });
	const { validity, to } = await move.move([4, 5], "Archive");
	move.close();
	assert.deepEqual([validity, ...to], ["9", [4, 21], [5, 22]]);
});
