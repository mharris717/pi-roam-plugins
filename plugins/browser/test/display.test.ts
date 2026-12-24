import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { type AddressInfo, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner,
	type PagePerson,
	person,
	refused,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { DisplayKind } from "../contract.ts";
import { DisplayDraft } from "../own.ts";
import { Bytes, vncAnswer } from "../rfb.ts";
import { asServer, eventually, holding, makeFor, piOf, ROOT } from "./site.ts";

const CHALLENGE = Buffer.alloc(16, 7);
const KEY = Buffer.from([4, 1, 0, 0, 0, 0, 0, 97]);
const LOOK = Buffer.from([3, 1, 0, 0, 0, 0, 1, 0, 1, 0]);

let admin: string;
let t: TestServer;
let pi: WorkspaceId;
let mike: PagePerson;
let display: Vnc;

beforeEach(async () => {
	admin = await mkdtemp(join(tmpdir(), "display-policy-"));
	await writeFile(join(admin, "pi.json"), "{}");
	t = await testServer({ plugins: [ROOT], admin: { folder: admin } }, context);
	pi = await piOf(t);
	mike = await owner(t, context);
	display = await startVnc("secret");
});

afterEach(async () => {
	await t?.close(context);
	display?.close();
	await rm(admin, { recursive: true, force: true });
});

const address = () => ({ host: "127.0.0.1", port: display.port });

/** Makes the display as Mike's page does, with `password` staged first. */
async function made(password?: string) {
	const client = await t.client(mike, context);
	return client.root(async (ctx) => {
		const draft = await ctx.get(DisplayDraft, { workspace: pi });
		const handle = password === undefined ? undefined : (await draft.stagePassword({ password }, ctx)).handle;
		const input = { address: address(), ...(handle === undefined ? {} : { password: handle }) };
		return makeFor(t, DisplayKind, { workspace: pi, person: mike.person, input });
	}, context);
}

it("bridges a display with its password, keys only with Control", async () => {
	const thing = await made("secret");
	const ann = await person(t, { name: "Ann", in: [pi], role: "viewer" }, context);
	const see = (principal: PagePerson) =>
		holding(t, DisplayKind, { principal, workspace: pi, thing }, async (ref, ctx) => {
			await eventually("its address", () => ref.address!.value.port === display.port);
			assert.equal(ref.hasPassword!.value, true);
			const { url, control } = await ref.screenSocket!({}, ctx);
			const viewer = await view(url, principal);
			assert.equal(await viewer.picture(), "PICTURE");
			display.heard.length = 0;
			viewer.send(Buffer.concat([KEY, LOOK]));
			await eventually("the look", () => Buffer.concat(display.heard).includes(LOOK));
			const typed = Buffer.concat(display.heard).includes(KEY);
			viewer.close();
			await eventually("the connection's end", () => display.open() === 0);
			return { control, typed };
		});
	assert.deepEqual(await see(mike), { control: true, typed: true });
	assert.deepEqual(await see(ann), { control: false, typed: false });
});

it("closes with why the display was not shown", async () => {
	const why = async (thing: Awaited<ReturnType<typeof made>>) =>
		holding(
			t,
			DisplayKind,
			{ principal: mike, workspace: pi, thing },
			async (ref, ctx) => (await view((await ref.screenSocket!({}, ctx)).url, mike)).closed,
		);
	assert.deepEqual(await why(await made("wrong")), [4502, "displayBadPassword"]);
	const open = await made();
	assert.deepEqual(await why(open), [4502, "displayNeedsPassword"]);
	display.close();
	assert.deepEqual(await why(open), [4502, "displayUnreachable"]);
});

it("ends the picture when the display is removed or device policy denies it", async () => {
	const thing = await made("secret");
	const other = await made("secret");
	await holding(t, DisplayKind, { principal: mike, workspace: pi, thing }, async (ref, ctx) => {
		const viewer = await view((await ref.screenSocket!({}, ctx)).url, mike);
		await viewer.picture();
		await asServer(t, async (root) => (await root.get(Things, {})).remove({ thing }, root));
		assert.equal((await viewer.closed)[0], 4000);
	});
	await holding(t, DisplayKind, { principal: mike, workspace: pi, thing: other }, async (ref, ctx) => {
		const viewer = await view((await ref.screenSocket!({}, ctx)).url, mike);
		await viewer.picture();
		const deny = [{ url: `http://127.0.0.1:${display.port}/` }];
		await writeFile(join(admin, "pi.json"), JSON.stringify({ kinds: { "rcarmo.browser.display": { deny } } }));
		assert.equal((await viewer.closed)[0], 4000);
	});
	await eventually("no connection", () => display.open() === 0);
	await assert.rejects(made("secret"));
});

it("stages a password only for a person who may make displays, and for them alone", async () => {
	const ann = await person(t, { name: "Ann", in: [pi], role: "viewer" }, context);
	const client = await t.client(ann, context);
	await refused(
		client.root(
			async (ctx) => (await ctx.get(DisplayDraft, { workspace: pi })).stagePassword({ password: "x" }, ctx),
			context,
		),
		"forbidden",
	);
	const input = { address: address(), password: "0123" };
	await refused(makeFor(t, DisplayKind, { workspace: pi, person: mike.person, input }), "invalid", "staleHandle");
});

/** A small VNC server: it asks for `password`, then says `PICTURE`, and keeps what viewers send. */
type Vnc = { readonly port: number; readonly heard: Buffer[]; open(): number; close(): void };

async function startVnc(password: string): Promise<Vnc> {
	const heard: Buffer[] = [];
	const sockets = new Set<Socket>();
	const server: Server = createServer((socket) => {
		sockets.add(socket);
		socket.on("error", () => {});
		socket.on("close", () => sockets.delete(socket));
		const from = new Bytes();
		let signedIn = false;
		socket.on("data", (chunk: Buffer) => (signedIn ? heard.push(chunk) : from.push(chunk)));
		void (async () => {
			socket.write("RFB 003.008\n");
			await from.take(12);
			socket.write(Buffer.from([1, 2]));
			await from.take(1);
			socket.write(CHALLENGE);
			const right = (await from.take(16)).equals(vncAnswer(CHALLENGE, Buffer.from(password)));
			socket.write(Buffer.from([0, 0, 0, right ? 0 : 1]));
			if (!right) return socket.end();
			assert.deepEqual([...(await from.take(1))], [1]);
			signedIn = true;
			socket.write("PICTURE");
		})();
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		port: (server.address() as AddressInfo).port,
		heard,
		open: () => sockets.size,
		close: () => {
			server.close();
			for (const socket of sockets) socket.destroy();
		},
	};
}

/** A page's viewer on the display's socket at `url`: it signs in as noVNC does, to a server that asks for nothing. */
async function view(url: string, principal: PagePerson) {
	const { pathname } = new URL(url, "http://localhost");
	const headers = { authorization: `Bearer ${t.token(principal)}` };
	// Node's `WebSocket` takes headers, which the DOM's type doesn't know.
	const socket = new WebSocket(`ws://127.0.0.1:${t.port}${pathname}`, { headers } as unknown as string[]);
	socket.binaryType = "arraybuffer";
	const from = new Bytes();
	socket.onmessage = ({ data }) => from.push(Buffer.from(data as ArrayBuffer));
	const closed = new Promise<[number, string]>((resolve) => {
		socket.onclose = ({ code, reason }) => resolve([code, reason]);
	});
	await new Promise<void>((resolve, reject) => {
		socket.onopen = () => resolve();
		socket.onerror = () => reject(new Error("no socket"));
	});
	return {
		closed,
		send: (bytes: Buffer) => socket.send(new Uint8Array(bytes)),
		close: () => socket.close(),
		picture: async () => {
			assert.equal((await from.take(12)).toString("latin1"), "RFB 003.008\n");
			socket.send(new TextEncoder().encode("RFB 003.008\n"));
			assert.deepEqual([...(await from.take(2))], [1, 1]);
			socket.send(new Uint8Array([1]));
			assert.deepEqual([...(await from.take(4))], [0, 0, 0, 0]);
			socket.send(new Uint8Array([1]));
			return (await from.take(7)).toString("latin1");
		},
	};
}
