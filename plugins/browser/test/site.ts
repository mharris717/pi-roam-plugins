// A web site for the browser tests, on a free port of this machine, and what the tests share around a real Chromium.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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
const leaking = (origin: string) => `<title>Leaking</title><img src="/secret/image"><script>
const say = (text) => { document.title = text; };
fetch("/secret/fetch").then(() => say("reached"), () => say("refused"));
new Worker(URL.createObjectURL(new Blob(["fetch('${origin}/secret/worker')"])));
</script>`;

/** A running site: its address, the paths asked of it so far, and its end. */
export type Site = { readonly origin: string; readonly asked: string[]; close(): Promise<void> };

/** Starts the site. */
export async function startSite(): Promise<Site> {
	const asked: string[] = [];
	const server = createServer((request, response) => {
		const path = request.url ?? "/";
		asked.push(path);
		response.setHeader("content-type", "text/html");
		if (path === "/") response.end(HOME);
		else if (path === "/frame") response.end(FRAME);
		else if (path === "/leaking") response.end(leaking(origin));
		else if (path === "/hop") response.writeHead(302, { location: "/secret/hop" }).end();
		else if (path === "/built") response.end(BUILT);
		else if (path === "/late") response.end(LATE);
		else if (path === "/slow") setTimeout(() => response.end("<title>Slow</title>"), 700);
		else response.end(`<title>${path}</title><h1>${path}</h1>`);
	});
	await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
	const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
	return {
		origin,
		asked,
		close: async () => {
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
	const line = snapshot.split("\n").find((each) => each.includes(text));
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
