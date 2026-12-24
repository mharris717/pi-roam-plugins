// The remote display kind on the server: a VNC server's address, its password in `Secrets`, and the socket that
// bridges a page's viewer to it (`rfb.ts`). Each viewer has a connection of its own, open while its person's access to
// the display lasts; their keys and pointer pass only with Control.

import { connect } from "node:net";
import {
	type Ctx,
	contribute,
	type FacetHost,
	invalid,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	str,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { Http, Things, thingServer, type WebSocketHandle } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { hasTick, socketAddress } from "./access.ts";
import { restarting } from "./browser-kind.ts";
import { type DisplayAddress, DisplayId, DisplayInput, DisplayKind, DisplayPort } from "./contract.ts";
import { serveDisplayDraft } from "./display-draft.ts";
import { CLOSE_AGAIN, CLOSE_DISPLAY, PING_MS, SCREEN_PATH } from "./own.ts";
import { browserPlugin } from "./plugin.ts";
import { admitViewer, Bytes, DisplayError, signInToDisplay, ViewerMessages } from "./rfb.ts";
import { recoverRuns, runsUrl } from "./runs.ts";
import { Tickets } from "./tickets.ts";

/** A display's address and its password's `Secrets` token (`""`: none); host `""` until it is made. */
const Stored = browserPlugin.thingValue(DisplayKind, "address", {
	version: 1,
	schema: obj({ host: str(), port: DisplayPort, token: str() }),
	empty: { host: "", port: 1, token: "" },
});

/** Settles what device policy knows of a display from its stored address. */
const DisplayFacts = browserPlugin.local("display-facts", {
	version: 1,
	params: { display: DisplayId },
	members: { recover: method(undefined, nul()) },
});

/** What a ticket of a display's socket lets in. */
type Viewing = {
	readonly address: DisplayAddress;
	/** Its password's bytes, read as the display asks; none when it has none. */
	readonly password: () => Promise<Buffer> | undefined;
	readonly controls: () => boolean;
	readonly life: AbortSignal;
};

/** How long a display may take to answer, up to where its picture starts. */
const ANSWER_MS = 15_000;

/** What a viewer may lag behind before the display's bytes wait for it. */
const LAG_MAX = 4 * 1024 * 1024;

/** Serves the remote display kind on `host`. */
export function serveDisplayKind(host: FacetHost<PiRoamPrincipal>): void {
	const staging = serveDisplayDraft(host);
	const tickets = new Tickets<Viewing>();
	host.serve(DisplayFacts, ({ display }, self) => {
		const things = self.get(Things, {});
		const stored = Stored.at(self, display);
		return {
			recover: async (ctx) => {
				const { host: name } = stored.value.value;
				await recoverRuns(things, display, name === "" ? undefined : displayUrl(stored.value.value), ctx);
				return null;
			},
		};
	});
	thingServer(host, DisplayKind, {
		values: [Stored],
		policy: {
			restrict: {
				runs: {
					prepared: DisplayInput,
					prepare: async (input) => {
						if (!URL.canParse(displayUrl(input.address)))
							throw invalid("args", "browser: the display's host is no host name");
						return input;
					},
					runsOf: ({ address }) => runsUrl(displayUrl(address)),
					recover: async (thing, ctx) => {
						await (await ctx.get(DisplayFacts, { display: thing })).recover(ctx);
					},
				},
			},
		},
		implement: ({ thing, workspace, caller, self }) => {
			const stored = Stored.at(self, thing);
			const signIns = self.get(SignIns, {});
			const secrets = self.get(Secrets, {});
			let controls = false;
			self.on(hasTick(self, { workspace, thing, caller, tick: "control" }), async ({ value }) => {
				controls = value;
			});
			let live: Ctx<PiRoamPrincipal> | undefined;
			self.onLive(async (ctx) => {
				live = ctx;
				await untilAborted(ctx);
			});
			return {
				address: () => self.derive([stored.value], ([{ host: name, port }]) => ({ host: name, port })),
				hasPassword: () => self.derive([stored.value], ([{ token }]) => token !== ""),
				screenSocket: async (_args, ctx) => {
					const now = live;
					if (now?.abortSignal === undefined) throw restarting();
					const { host: name, port, token } = stored.value.value;
					const ticket = tickets.give({
						address: { host: name, port },
						password: () =>
							token === ""
								? undefined
								: withSecret(secrets, { thing, token }, (bytes) => Buffer.from(bytes), now),
						controls: () => controls,
						life: now.abortSignal,
					});
					return { url: await socketAddress(signIns, `${SCREEN_PATH}/${ticket}`, ctx), control: controls };
				},
			};
		},
		making: async ({ thing, prepared, by }, ctx) => {
			// The kind says what its things run: every make of it is prepared.
			const { address, password } = prepared!;
			let token = "";
			if (password !== undefined) {
				const bytes = staging.take(by.kind === "person" ? by.person : undefined, password);
				try {
					token = await (await ctx.get(Secrets, {})).put({ thing, value: bytes }, ctx);
				} finally {
					bytes.fill(0);
				}
			}
			await Stored.start(thing, { ...address, token }, ctx);
		},
	});
	contribute(host, browserPlugin.id("screen"), (self) => {
		self.contribute(Http, {
			sockets: {
				[`${SCREEN_PATH}/:ticket`]: async (socket, request) => {
					const viewing = tickets.take(request.params.ticket);
					if (viewing === undefined || viewing.life.aborted) socket.close(CLOSE_AGAIN, "again");
					else await bridge(socket, viewing);
				},
			},
			maxPayload: 2 * 1024 * 1024,
		});
	});
}

/** A display's address as device policy reads it: rules match its host and port as an `http` origin. */
export function displayUrl({ host, port }: DisplayAddress): string {
	return `http://${host.includes(":") ? `[${host}]` : host}:${port}/`;
}

/** Bridges `socket` to the display of `viewing` until either ends, or the person's access does. */
async function bridge(socket: WebSocketHandle, { address, password, controls, life }: Viewing): Promise<void> {
	const display = connect({ host: address.host, port: address.port });
	display.setNoDelay(true);
	const fromDisplay = new Bytes();
	const fromPage = new Bytes();
	const send = (bytes: Buffer) => {
		if (socket.readyState === socket.OPEN) socket.send(bytes);
	};
	const end = () => socket.close(CLOSE_AGAIN, "again");
	const lost = () => fromDisplay.fail(new DisplayError("displayUnreachable"));
	const taken = (chunk: Buffer) => fromDisplay.push(chunk);
	const typed = (chunk: Buffer) => fromPage.push(chunk);
	const ping = setInterval(() => socket.ping(), PING_MS);
	const slow = setTimeout(lost, ANSWER_MS);
	life.addEventListener("abort", end, { once: true });
	socket.once("close", () => {
		clearInterval(ping);
		clearTimeout(slow);
		life.removeEventListener("abort", end);
		fromPage.fail(new Error("browser: the page left"));
		lost();
		display.destroy();
	});
	display.on("error", lost);
	display.on("close", lost);
	display.on("data", taken);
	socket.on("message", typed);
	try {
		await signInToDisplay(fromDisplay, (bytes) => display.write(bytes), password);
		await admitViewer(fromPage, send);
	} catch (error) {
		display.destroy();
		if (error instanceof DisplayError) socket.close(CLOSE_DISPLAY, error.reason);
		else socket.close();
		return;
	}
	clearTimeout(slow);
	// The viewer's word that it shares the display, then both ways.
	display.write(Buffer.from([1]));
	const messages = new ViewerMessages();
	const pass = (chunk: Buffer) => {
		try {
			for (const message of messages.push(chunk, controls() && !life.aborted)) display.write(message);
		} catch {
			socket.close(1003, "unknown message");
		}
	};
	socket.off("message", typed);
	socket.on("message", pass);
	pass(fromPage.rest());
	display.off("data", taken);
	send(fromDisplay.rest());
	display.on("data", (chunk: Buffer) => {
		if (socket.readyState !== socket.OPEN) return;
		socket.send(chunk, () => {
			if (display.isPaused() && socket.bufferedAmount < LAG_MAX) display.resume();
		});
		if (socket.bufferedAmount >= LAG_MAX) display.pause();
	});
	display.once("close", () => socket.close(CLOSE_DISPLAY, "displayUnreachable"));
	if (display.destroyed) socket.close(CLOSE_DISPLAY, "displayUnreachable");
}
