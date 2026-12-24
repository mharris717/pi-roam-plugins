// The managed browser kind on the server: its object over the browser's life (`browser-run.ts`), the machine rule at
// each call that drives it, device policy over the pages it opens, and the live view's socket. The socket shows the
// shown tab as JPEG frames, the newest only, and takes pointer, wheel, keys and text while its person may drive.

import {
	ChordError,
	type Ctx,
	checkValue,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { Http, thingServer, type WebSocketHandle } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { hasTick, machineCheck, socketAddress, usesMachine } from "./access.ts";
import { BrowserRun, type Browsers, Home, serveBrowserRun } from "./browser-run.ts";
import { type BrowserId, BrowserInput, BrowserKind } from "./contract.ts";
import type { ManagedBrowser } from "./managed-browser.ts";
import { messages } from "./messages.ts";
import { CLOSE_AGAIN, PING_MS, WATCH_PATH, WatchInput, type WatchMessage } from "./own.ts";
import { browserPlugin } from "./plugin.ts";
import { runsUrl } from "./runs.ts";
import { Tickets } from "./tickets.ts";

/** What a ticket of the live view lets in: the browser, whether its person may drive now, and the access's end. */
type Watching = { readonly browser: BrowserId; readonly drives: () => boolean; readonly life: AbortSignal };

/** Serves the managed browser kind on `host`. */
export function serveBrowserKind(host: FacetHost<PiRoamPrincipal>): void {
	const browsers = serveBrowserRun(host);
	const tickets = new Tickets<Watching>();
	thingServer(host, BrowserKind, {
		values: [Home],
		// Device policy says which addresses a browser may be made for, and which its pages may reach (`browser-run.ts`).
		policy: {
			restrict: {
				runs: {
					prepared: BrowserInput,
					prepare: async ({ home }) => ({ home: new URL(home).href }),
					runsOf: ({ home }) => runsUrl(home),
					recover: async (thing, ctx) => {
						await (await ctx.get(BrowserRun, { browser: thing })).recover(ctx);
					},
				},
			},
		},
		implement: ({ thing, workspace, caller, self }) => {
			const run = self.get(BrowserRun, { browser: thing });
			const signIns = self.get(SignIns, {});
			const mayDrive = machineCheck(self, workspace, caller);
			const control = hasTick(self, { workspace, thing, caller, tick: "control" });
			const machine = usesMachine(self, workspace, caller);
			let drives = false;
			self.on(
				self.derive([control, machine], ([ticked, uses]) => ticked && uses),
				async ({ value }) => {
					drives = value;
				},
			);
			let life: AbortSignal | undefined;
			self.onLive(async (ctx) => {
				life = ctx.abortSignal;
				await untilAborted(ctx);
			});
			/** The browser, for a caller who may drive it. */
			const driven = async (ctx: Ctx<PiRoamPrincipal>): Promise<ManagedBrowser> => {
				await mayDrive(ctx);
				return heldIn(browsers, thing);
			};
			return {
				home: () => run.home,
				status: () => run.status,
				problem: () => run.problem,
				tabs: () => run.tabs,
				watchSocket: async (_args, ctx) => {
					if (life === undefined) throw restarting();
					const ticket = tickets.give({ browser: thing, drives: () => drives, life });
					return { url: await socketAddress(signIns, `${WATCH_PATH}/${ticket}`, ctx) };
				},
				inspect: ({ tab, find }) => heldIn(browsers, thing).inspect(tab, find),
				waitFor: ({ tab, text, gone, seconds }, ctx) =>
					heldIn(browsers, thing).waitFor(
						tab,
						{ text, gone: gone ?? false, ms: (seconds ?? 10) * 1000 },
						ctx.abortSignal,
					),
				console: async ({ tab }) => heldIn(browsers, thing).console(tab),
				screenshot: ({ tab, fullPage, top }) =>
					heldIn(browsers, thing).screenshot(tab, fullPage === true ? (top ?? 0) : undefined),
				start: async (_args, ctx) => {
					await (await driven(ctx)).start();
					return null;
				},
				stop: async (_args, ctx) => {
					await (await driven(ctx)).stop();
					return null;
				},
				openTab: async ({ url }, ctx) => (await driven(ctx)).open(url),
				closeTab: async ({ tab }, ctx) => {
					await (await driven(ctx)).close(tab);
					return null;
				},
				showTab: async ({ tab }, ctx) => (await driven(ctx)).show(tab),
				navigate: async ({ tab, url }, ctx) => (await driven(ctx)).navigate(tab, url),
				travel: async ({ tab, to }, ctx) => (await driven(ctx)).travel(tab, to),
				click: async ({ tab, at, button, clicks }, ctx) =>
					(await driven(ctx)).click(tab, at, button ?? "left", clicks ?? 1),
				hover: async ({ tab, at }, ctx) => (await driven(ctx)).hover(tab, at),
				type: async ({ tab, ref, text, clear, submit }, ctx) =>
					(await driven(ctx)).type(tab, { ref, text, clear: clear ?? false, submit: submit ?? false }),
				press: async ({ tab, key }, ctx) => (await driven(ctx)).press(tab, key),
			};
		},
		making: async ({ thing, prepared }, ctx) => {
			// The kind says what its things run: every make of it is prepared.
			await Home.start(thing, prepared!.home, ctx);
		},
	});
	contribute(host, browserPlugin.id("watch"), (self) => {
		self.contribute(Http, {
			sockets: {
				[`${WATCH_PATH}/:ticket`]: async (socket, request) => {
					const watching = tickets.take(request.params.ticket);
					const managed = watching === undefined ? undefined : browsers.get(watching.browser);
					if (watching === undefined || managed === undefined || watching.life.aborted) {
						socket.close(CLOSE_AGAIN, "again");
						return;
					}
					show(socket, managed, watching);
				},
			},
			maxPayload: 256 * 1024,
		});
	});
}

/** Shows `managed`'s shown tab on `socket` while its person's access lasts. */
function show(socket: WebSocketHandle, managed: ManagedBrowser, { drives, life }: Watching): void {
	let waiting: Buffer | undefined;
	let sending = false;
	const say = (message: WatchMessage) => {
		if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
	};
	// The newest frame only: a slow page skips those drawn while one was on its way.
	const next = () => {
		if (sending || waiting === undefined || socket.readyState !== socket.OPEN) return;
		const frame = waiting;
		waiting = undefined;
		sending = true;
		socket.send(frame, () => {
			sending = false;
			next();
		});
	};
	const unwatch = managed.watch({
		frame: (jpeg) => {
			waiting = jpeg;
			next();
		},
		blank: () => {
			waiting = undefined;
			say({ type: "blank" });
		},
	});
	const ping = setInterval(() => say({ type: "ping" }), PING_MS);
	const end = () => socket.close(CLOSE_AGAIN, "again");
	life.addEventListener("abort", end, { once: true });
	socket.on("message", (data: Buffer, binary: boolean) => {
		if (binary || !drives() || life.aborted) return;
		const input = parsed(String(data));
		// The page's bytes: what is no input of this plugin's page is dropped.
		if (checkValue(WatchInput, input) === undefined) managed.input(input as WatchInput);
	});
	socket.once("close", () => {
		clearInterval(ping);
		life.removeEventListener("abort", end);
		unwatch();
	});
}

function parsed(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/** Browser `browser` as held now; refused in the moment this plugin restarts. */
function heldIn(browsers: Browsers, browser: BrowserId): ManagedBrowser {
	const managed = browsers.get(browser);
	if (managed === undefined) throw restarting();
	return managed;
}

/** A passing refusal: the page and the agents try again. */
export function restarting(): ChordError {
	return new ChordError({
		code: "unavailable",
		message: "browser: the plugin restarts; try again",
		details: { message: messages.message("restarting") },
	});
}
