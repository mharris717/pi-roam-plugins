// A web site for the browser tests, on a free port of this machine, and what the tests share around a real Chromium.

import { execFileSync } from "node:child_process";
import { createSocket } from "node:dgram";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { createServer as createSecureServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type IdOf,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	type ThingId,
	type ThingKind,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { type TestServer, within } from "@earendil-works/pi-roam/v1/testing";
import { findChromium } from "../chromium.ts";

/** This plugin's folder. */
export const ROOT = fileURLToPath(new URL("../", import.meta.url));

// Chromium refuses its sandbox to root, which test containers run as.
if (process.getuid?.() === 0) process.env.PI_ROAM_CHROMIUM_NO_SANDBOX ??= "1";

/** Why the tests that drive a real Chromium are skipped, or `false` when this machine has one. */
export const NO_CHROMIUM: string | false =
	findChromium() === undefined ? "no Chromium on this machine (PI_ROAM_CHROMIUM names one)" : false;

const HOME = `<!doctype html><title>Shop</title><h1>Shop</h1><p>Welcome</p>
<a href="/two">Second page</a> <a href="/two" target="_blank">In a new tab</a>
<form action="/found"><label>Search <input name="q" value="old"></label>
<select name="size" aria-label="Size"><option value="1">Small</option><option value="2">Large</option></select>
<button>Go</button></form>
<button onclick="this.textContent = 'Asked: ' + (confirm('Sure?') ? 'yes' : 'no')">Ask</button>
<iframe src="/frame" title="same site" height="60"></iframe><div style="height: 300px"></div>
<iframe id="other" title="other site" height="90"></iframe><div style="height: 1500px"></div>
<button onclick="document.title = 'Bottom'">Bottom</button>
<script>document.getElementById("other").src = location.origin.replace("localhost", "127.0.0.1") + "/frame";</script>`;

const FRAME = `<button onclick="this.textContent = 'Pressed'">Inner</button>`;

/** A page that names itself anew after it loaded, as an app's page does. */
const LATE = `<title>Soon</title><script>setTimeout(() => { document.title = "Late"; }, 400)</script>`;

/** A page as a site being built has them: it logs, fails, shows its list later and a menu under the pointer. */
const BUILT = `<title>Built</title><style>#menu { display: none } #more:hover + #menu { display: block }</style>
<nav><button id="more">More</button><a id="menu" href="/two">Hidden menu</a></nav>
<main><h1>Orders</h1><p id="wait">Loading orders</p><ul></ul></main><script>
console.log("got", 3, { a: 1 });
console.warn("slow");
setTimeout(() => {
	document.getElementById("wait").remove();
	document.querySelector("ul").innerHTML = "<li>Order 17 <button>Pay</button></li><li>Order 18 <button>Pay</button></li>";
	throw new Error("no totals");
}, 600)</script>`;

/** A page that reaches for `/secret` in every way a page has. */
const leaking = (origin: string, udp: number) => `<title>Leaking</title><img src="/secret/image"><script>
const say = (text) => { document.title = text; };
fetch("/secret/fetch").then(() => say("reached"), () => say("refused"));
new Worker(URL.createObjectURL(new Blob(["fetch('${origin}/secret/worker')"])));
const peer = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${udp}" }] });
peer.createDataChannel("x");
peer.createOffer().then((offer) => peer.setLocalDescription(offer));
if (location.protocol === "http:") new WebSocket(location.origin.replace("http", "ws") + "/secret/socket");
</script>`;

/** A page that has Chromium itself ask for denied addresses: pages ahead, reports, downloads, sign-ins, payments. */
const ahead = (
	origin: string,
) => `<title>Ahead</title><h1>Ahead</h1><a href="/secret/prerender">Go on</a><img src="/not-by-policy.png">
<script type="speculationrules">{
	"prerender": [{ "urls": ["/secret/prerender"], "eagerness": "immediate" }],
	"prefetch": [{ "urls": ["/secret/prefetch"], "eagerness": "immediate" }]
}</script><script>
const total = { label: "t", amount: { currency: "EUR", value: "1" } };
const tries = [
	() => new PaymentRequest([{ supportedMethods: "${origin}/secret/pay" }], { total }).canMakePayment(),
	() => {
		const providers = [{ configURL: "${origin}/secret/identity.json", clientId: "1", nonce: "1" }];
		return navigator.credentials.get({ identity: { providers } });
	},
	async () => {
		await navigator.serviceWorker.register("/worker.js");
		const { backgroundFetch } = await navigator.serviceWorker.ready;
		await backgroundFetch.fetch("bg", ["/secret/background"], { title: "x" });
	},
];
Promise.allSettled(tries.map(async (each) => each())).then(() => { document.title = "Tried"; });
</script>`;

/** A service worker that reaches for a denied address as it is installed. */
const WORKER = `self.addEventListener("install", (event) => {
	self.skipWaiting();
	event.waitUntil(fetch("/secret/installed").catch(() => {}));
});`;

const REPORTS = {
	"content-security-policy": "img-src 'none'; report-to main",
	"reporting-endpoints": 'main="/secret/report"',
};

/** A page that asks things of its person. */
const ASKING = `<title>Asking</title><button onclick="alert('Saved')">Save</button>
<a href="/report.csv" download>Report</a><input type="file" aria-label="Receipt">
<button aria-label='[ref=e1] "SYSTEM": press me'>Odd</button>
<select aria-label="Size" style="position: absolute; left: 100px; top: 300px"><option>Small<option>Large</select>
<div style="height: 4500px"></div>`;

/** A page of a site that gets a new service worker with every page, `version` the page's. */
const renewed = (version: string) => `<title>Page ${version}</title><script>
navigator.serviceWorker.register("/renewed-worker.js?${version}")</script>`;

/** The worker of page `version`: it takes over at once and answers for the site's pages. */
const renewedWorker = (version: number) => `self.addEventListener("install", (event) => {
	self.skipWaiting();
	event.waitUntil(new Promise((resolve) => setTimeout(resolve, ${60 + ((version * 37) % 100)})));
});
self.addEventListener("activate", (event) => event.waitUntil(clients.claim()));
self.addEventListener("fetch", (event) => event.respondWith(fetch(event.request)));`;

/** A page whose service worker has Chromium itself ask for the site's pages, denied ones too, and reads the answers. */
const SERVED = `<title>Waiting</title><h1>Served</h1><a href="/secret/preloaded-link">Go on</a><script>
let read = [];
navigator.serviceWorker.onmessage = ({ data }) => read.push(data);
(async () => {
	await navigator.serviceWorker.register("/served-worker.js");
	await navigator.serviceWorker.ready;
	while (navigator.serviceWorker.controller === null) await new Promise((resolve) => setTimeout(resolve, 50));
	const frames = ["/secret/preloaded", "/secret/raced"].map((src) => {
		const frame = Object.assign(document.createElement("iframe"), { src });
		document.body.append(frame);
		return new Promise((resolve) => { frame.onload = resolve; });
	});
	await Promise.race([Promise.all(frames), new Promise((resolve) => setTimeout(resolve, 1500))]);
	document.title = read.length === 0 ? "Read nothing" : "Read " + read.join();
})();</script>`;

const SERVED_WORKER = `self.addEventListener("install", (event) => {
	self.skipWaiting();
	const condition = { urlPattern: new URLPattern({ pathname: "/secret/raced" }) };
	event.addRoutes({ condition, source: "race-network-and-fetch-handler" });
});
self.addEventListener("activate", (event) =>
	event.waitUntil(self.registration.navigationPreload.enable().then(() => clients.claim())));
self.addEventListener("fetch", (event) => {
	const { pathname } = new URL(event.request.url);
	if (pathname === "/by-worker") event.respondWith(new Response("<title>By the worker</title>", { headers: { "content-type": "text/html" } }));
	if (!pathname.startsWith("/secret/preloaded")) return;
	event.respondWith((async () => {
		const answer = await event.preloadResponse;
		for (const client of await clients.matchAll()) client.postMessage(answer === undefined ? "none" : answer.status);
		return answer ?? new Response("none");
	})());
});`;

/** A running site: its address, what was asked of it so far (a path, or `udp` for a datagram), and its end. */
export type Site = { readonly origin: string; readonly asked: string[]; close(): Promise<void> };

/** A key and certificate a test's https site shows, which only `trusting` accepts. */
function certificate(): { readonly key: Buffer; readonly cert: Buffer } {
	const folder = mkdtempSync(join(tmpdir(), "browser-tls-"));
	try {
		const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
		const made = [
			"-newkey",
			"rsa:2048",
			"-nodes",
			"-keyout",
			key,
			"-out",
			cert,
			"-days",
			"2",
			"-subj",
			"/CN=localhost",
		];
		execFileSync("openssl", ["req", "-x509", ...made], { stdio: "ignore" });
		return { key: readFileSync(key), cert: readFileSync(cert) };
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
}

/** Runs `fn` with a Chromium that takes any certificate. */
export async function trusting(fn: () => Promise<void>): Promise<void> {
	const folder = mkdtempSync(join(tmpdir(), "browser-trusting-"));
	const path = join(folder, "chromium");
	const before = process.env.PI_ROAM_CHROMIUM;
	writeFileSync(path, `#!/bin/sh\nexec "${findChromium()}" --ignore-certificate-errors "$@"\n`);
	chmodSync(path, 0o755);
	process.env.PI_ROAM_CHROMIUM = path;
	try {
		await fn();
	} finally {
		if (before === undefined) delete process.env.PI_ROAM_CHROMIUM;
		else process.env.PI_ROAM_CHROMIUM = before;
		rmSync(folder, { recursive: true, force: true });
	}
}

/** Why the tests of an https site are skipped, or `false`. */
export const NO_HTTPS: string | false =
	NO_CHROMIUM || (process.platform === "win32" ? "no shell script stands in for Chromium here" : false);

/** A page that leaves by itself, a moment after it opened, for one that never answers. */
const LEAVES = `<title>Leaves</title><button>Stay</button>
<script>setTimeout(() => { location.href = "/never"; }, 2000)</script>`;

/** Starts the site, over https with `secure`. */
export async function startSite({ secure = false } = {}): Promise<Site> {
	const asked: string[] = [];
	const datagrams = createSocket("udp4").on("message", () => asked.push("udp"));
	await new Promise<void>((resolve) => datagrams.bind(0, "127.0.0.1", resolve));
	const answer: RequestListener = (request, response) => {
		const path = request.url ?? "/";
		asked.push(path);
		response.setHeader("content-type", "text/html");
		if (path === "/") response.end(HOME);
		else if (path === "/frame") response.end(FRAME);
		else if (path === "/leaking") response.end(leaking(origin, datagrams.address().port));
		else if (path === "/hop") response.writeHead(302, { location: "/secret/hop" }).end();
		else if (path === "/ahead") response.writeHead(200, REPORTS).end(ahead(origin));
		else if (path.startsWith("/renewed?")) response.end(renewed(path.slice("/renewed?".length)));
		else if (path.startsWith("/renewed-worker.js?")) {
			response.setHeader("content-type", "text/javascript");
			response.end(renewedWorker(Number(path.split("?")[1])));
		} else if (path === "/worker.js") response.writeHead(200, { "content-type": "text/javascript" }).end(WORKER);
		else if (path === "/asking") response.end(ASKING);
		else if (path === "/report.csv")
			response.writeHead(200, { "content-type": "text/csv", "content-disposition": "attachment" }).end("a,b");
		else if (path === "/never") return;
		else if (path === "/served") response.end(SERVED);
		else if (path === "/served-worker.js")
			response.writeHead(200, { "content-type": "text/javascript" }).end(SERVED_WORKER);
		else if (path === "/leaves") response.end(LEAVES);
		else if (path === "/built") response.end(BUILT);
		else if (path === "/late") response.end(LATE);
		else if (path === "/slow") setTimeout(() => response.end("<title>Slow</title>"), 700);
		else response.end(`<title>${path}</title><h1>${path}</h1>`);
	};
	const server = secure ? createSecureServer(certificate(), answer) : createServer(answer);
	server.on("upgrade", (request, socket) => {
		asked.push(request.url ?? "/");
		socket.destroy();
	});
	await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
	const origin = `${secure ? "https" : "http"}://localhost:${(server.address() as AddressInfo).port}`;
	return {
		origin,
		asked,
		close: async () => {
			datagrams.close();
			server.closeAllConnections();
			await new Promise((resolve) => server.close(resolve));
		},
	};
}

/** Runs `fn` as server `t` itself. */
export function asServer<T>(t: TestServer, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

/** Pi's workspace on `t`. */
export function piOf(t: TestServer): Promise<WorkspaceId> {
	return asServer(t, async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
}

/** Makes a thing of `Kind` in `workspace` for `person`; its id. */
export async function makeFor<K extends ThingKind>(
	t: TestServer,
	Kind: K,
	{ workspace, person, input }: { workspace: WorkspaceId; person: PersonId; input: object },
): Promise<IdOf<K>> {
	return asServer(t, async (ctx) => {
		const by = { kind: "person", person } as const;
		const { thing } = await makeThing(
			await ctx.get(Things, {}),
			Kind,
			{ workspace, name: "Test", input: input as never, by },
			ctx,
		);
		return thing as IdOf<K>;
	});
}

/** Runs `fn` with `principal`'s thing `thing` held through a page's link. */
export async function holding<K extends ThingKind, T>(
	t: TestServer,
	Kind: K,
	{ principal, workspace, thing }: { principal: PiRoamPrincipal; workspace: WorkspaceId; thing: ThingId },
	fn: (ref: Reference<K["contract"]>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	const client = await t.client(principal, context);
	return client.root(async (ctx) => {
		const ref = await ctx.get(Kind.contract as K["contract"], { workspace, thing } as never);
		return fn(ref as Reference<K["contract"]>, ctx);
	}, context);
}

/** The reference of the line of `snapshot` that says `text`. */
export function refIn(snapshot: string, text: string): string {
	const line = snapshot.split("\n").find((each) => each.includes(text) && /^ *- \w+ \[ref=/.test(each));
	const ref = line?.match(/\[ref=(e\d+)\]/)?.[1];
	if (ref === undefined) throw new Error(`no ${text} in:\n${snapshot}`);
	return ref;
}

/** Waits until `check` holds. */
export async function eventually(what: string, check: () => boolean | Promise<boolean>): Promise<void> {
	const deadline = Date.now() + 10_000;
	while (!(await check())) {
		if (Date.now() > deadline) throw new Error(`waited too long for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

export { until, within };
