// One managed browser's life on the server (`BrowserRun { browser }`), shared by everyone who holds it: its Chromium
// (`managed-browser.ts`), what device policy lets it reach, and its state as people and agents see it. While Chromium
// runs the object holds itself, so a browser goes on when the last page showing it closes; stopping, the thing going
// (deleted, archived, blocked by policy) and a reload of this plugin end Chromium with it.

import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import {
	arr,
	type Ctx,
	contribute,
	type FacetHost,
	invalid,
	method,
	nul,
	type PiRoamPrincipal,
	type Reference,
	str,
	union,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import {
	policyNow,
	policyRefusal,
	policySnapshot,
	ServerRuntime,
	ThingBlocks,
	ThingKinds,
	Things,
	writeBlock,
} from "@earendil-works/pi-roam/v1/server";
import { BrowserId, BrowserKind, BrowserStatus, Tab } from "./contract.ts";
import { type BrowserState, ManagedBrowser, STOPPED } from "./managed-browser.ts";
import { messages } from "./messages.ts";
import { browserPlugin } from "./plugin.ts";
import { recoverRuns, runsUrl } from "./runs.ts";

/** How many browsers run at once: each is a few hundred megabytes on Pi Roam's machine. */
export const BROWSERS_MAX = 8;

/** The page a browser opens at its start. */
export const Home = browserPlugin.thingValue(BrowserKind, "home", { version: 1, schema: str(), empty: "" });

/** One managed browser: see the file's head. Server code of this plugin only. */
export const BrowserRun = browserPlugin.local("run", {
	version: 1,
	params: { browser: BrowserId },
	members: {
		home: str(),
		status: BrowserStatus,
		problem: union([str(), nul()]),
		tabs: arr(Tab),
		/** Settles what device policy knows of the browser from its stored home page. */
		recover: method(undefined, nul()),
	},
});

/** The managed browsers held now, by id: what the kind's calls and the live view's socket act on. */
export type Browsers = ReadonlyMap<BrowserId, ManagedBrowser>;

/** Serves `BrowserRun` on `host`; answers the browsers held now. */
export function serveBrowserRun(host: FacetHost<PiRoamPrincipal>): Browsers {
	const browsers = new Map<BrowserId, ManagedBrowser>();
	let swept: Promise<string> | undefined;
	/** The folder profiles are made in, once those a crashed server left behind are gone. */
	const folderOf = (dataDir: string) => {
		swept ??= sweep(join(dataDir, "browser"));
		return swept;
	};
	// Swept as the plugin starts: what a crashed server left holds cookies and sign-ins.
	contribute(host, browserPlugin.id("profiles"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async () => {
			await folderOf(runtime.value.dataDir);
		});
	});
	host.serve(BrowserRun, ({ browser }, self) => {
		const home = Home.at(self, browser);
		const blocks = self.get(ThingBlocks, { thing: browser, kind: BrowserKind.name });
		const things = self.get(Things, {});
		const policy = policySnapshot(self);
		const kinds = self.registry(ThingKinds);
		const runtime = self.registry(ServerRuntime);
		const state = self.writable<BrowserState>(STOPPED);
		let live: Ctx<PiRoamPrincipal> | undefined;
		let ended = false;
		let held: Reference<typeof BrowserRun> | undefined;
		// One at a time: a hold is taken and given back in the order the browser started and stopped.
		let holding: Promise<void> = Promise.resolve();
		const hold = (runs: boolean) => {
			holding = holding
				.then(async () => {
					if (ended || live === undefined || runs === (held !== undefined)) return;
					if (runs) held = await live.get(BrowserRun, { browser });
					else {
						held?.release();
						held = undefined;
					}
				})
				.catch(() => {});
		};
		/** Why device policy keeps the browser from `url` now, as a make at that address would be refused. */
		const judge = (url: string): Error | undefined => {
			const facts = kinds.value.get(BrowserKind.name)?.value.policy;
			if (facts === undefined) return policyRefusal(BrowserKind.name, { reason: "unregistered" });
			const { block } = blocks.judged.value;
			if (block !== null) return policyRefusal(BrowserKind.name, block);
			const row = { thing: browser, runsState: 1, keptBy: "", keptFile: "" } as const;
			const refused = writeBlock(policyNow(policy), facts, row, runsUrl(url), { kind: "caller" });
			return refused === undefined ? undefined : policyRefusal(BrowserKind.name, refused);
		};
		/** Whether a rule of device policy names a path, not only a host. */
		const byPath = (): boolean => {
			const facts = kinds.value.get(BrowserKind.name)?.value.policy;
			const rules = facts === undefined ? undefined : policyNow(policy).compiled.of(facts);
			if (rules === undefined) return false;
			const matchers = [
				...rules.allow.flatMap((each) => each.matchers),
				...rules.deny.map(({ matcher }) => matcher),
			];
			return matchers.some((matcher) => matcher.kind === "url" && matcher.path.length > 0);
		};
		const managed: ManagedBrowser = new ManagedBrowser({
			home: () => home.value.value,
			folder: () => folderOf(runtime.value.dataDir),
			judge,
			byPath,
			full: () => (runningNow(browsers) < BROWSERS_MAX ? undefined : tooMany()),
			onChange: () => {
				if (ended) return;
				state.set(managed.state);
				const { status } = managed.state;
				hold(status === "starting" || status === "running");
			},
		});
		self.onLive(async (ctx) => {
			live = ctx;
			// What this ctx holds goes when the call returns: it lasts as long as the object.
			await untilAborted(ctx);
		});
		self.open(
			async () => {
				browsers.set(browser, managed);
				return managed;
			},
			async () => {
				ended = true;
				if (browsers.get(browser) === managed) browsers.delete(browser);
				await managed.stop();
			},
		);
		// Blocked by policy, or gone (deleted, archived): its pages end with it.
		self.on(blocks.judged, async ({ value: { block } }) => {
			if (block !== null && managed.state.status !== "stopped") await managed.stop();
		});
		self.on(policy, async () => managed.recheck());
		return {
			home: home.value,
			status: self.derive([state], ([{ status }]) => status),
			problem: self.derive([state], ([{ problem }]) => problem),
			tabs: self.derive([state], ([{ tabs }]) => [...tabs]),
			recover: async (ctx) => {
				await recoverRuns(things, browser, home.value.value === "" ? undefined : home.value.value, ctx);
				return null;
			},
		};
	});
	return browsers;
}

/** How many of `browsers` run or start now. */
function runningNow(browsers: Browsers): number {
	return [...browsers.values()].filter(({ state }) => state.status === "running" || state.status === "starting")
		.length;
}

/** Makes `folder`, empty: what is in it a server that crashed left. */
async function sweep(folder: string): Promise<string> {
	await rm(folder, { recursive: true, force: true });
	await mkdir(folder, { recursive: true, mode: 0o700 });
	return folder;
}

function tooMany(): Error {
	return invalid("args", `browser: ${BROWSERS_MAX} browsers run already: stop one first`, {
		message: messages.message("tooManyBrowsers", BROWSERS_MAX),
	});
}
