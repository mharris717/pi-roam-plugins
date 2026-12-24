// Serves the draw.io editor (`vendor/drawio/editor.zip`): its page, which the viewer frames, and its files, which the
// viewer hands into that frame. The page is sandboxed into an origin of its own by its CSP, not by the frame alone, and
// may connect nowhere: draw.io's scripts reach nothing of Pi Roam's, neither its sign-in nor its objects, and send a
// diagram to no one. The routes are public: they hold draw.io's published files and nothing else.

import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { HttpContribution, HttpRequest, HttpResponse } from "@earendil-works/pi-roam/v1/server";
import { EDITOR_PATH, EDITOR_VERSION, FRAME_SANDBOX } from "./editor-address.ts";
import { FRAME_START } from "./frame-start.ts";
import type { Zip } from "./zip.ts";

const gunzipped = promisify(gunzip);

const PAGE = "index.html";

/** The MIME types of the editor's files, by extension. */
const TYPES: Readonly<Record<string, string>> = {
	css: "text/css; charset=utf-8",
	gif: "image/gif",
	jpg: "image/jpeg",
	js: "text/javascript; charset=utf-8",
	json: "application/json",
	png: "image/png",
	svg: "image/svg+xml",
	ttf: "font/ttf",
	txt: "text/plain; charset=utf-8",
	xml: "text/xml; charset=utf-8",
};

/**
 * The page's CSP but who may frame it: its own inline code and the files it was handed, pictures a diagram names by
 * address, no connection.
 */
const PAGE_CSP = [
	"default-src 'none'",
	"script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
	"style-src 'unsafe-inline' blob:",
	"img-src data: blob: https:",
	"font-src data: blob:",
	"connect-src data: blob:",
	"worker-src blob:",
	"base-uri 'none'",
	"form-action 'none'",
	`sandbox ${FRAME_SANDBOX}`,
].join("; ");

/** The routes of the editor in `zip`. */
export function editorRoutes(zip: Zip): NonNullable<HttpContribution["routes"]> {
	return {
		[`GET ${EDITOR_PATH}/:version/*`]: { public: true, handler: (request) => served(zip, request) },
	};
}

async function served(zip: Zip, request: HttpRequest): Promise<HttpResponse> {
	const { version, "*": name = "" } = request.params;
	const mime = name === PAGE ? "text/html" : TYPES[name.slice(name.lastIndexOf(".") + 1)];
	const file = version === EDITOR_VERSION && mime !== undefined ? await zip.read(name) : undefined;
	if (mime === undefined || file === undefined) return { kind: "error", status: 404 };
	const { bytes, gzip } = file;
	if (name === PAGE) {
		const html = Buffer.from(gzip ? await gunzipped(bytes) : bytes).toString("utf8");
		return { kind: "html", body: framedPage(html), headers: pageHeaders(request.framer) };
	}
	return {
		kind: "bytes",
		mime,
		size: bytes.length,
		inline: true,
		read: async (offset, length) => bytes.subarray(offset, offset + length),
		headers: {
			// The version is in the address: what it names never changes.
			"Cache-Control": "public, max-age=31536000, immutable",
			...(gzip ? { "Content-Encoding": "gzip" } : {}),
		},
	};
}

/** draw.io's page `html` without the files it names, which it can't load, and with the script that gets them. */
function framedPage(html: string): string {
	return html
		.replace(/<link\b[^>]*>/g, "")
		.replace(/<script src="[^"]*"><\/script>/g, "")
		.replace("<head>", () => `<head><script>${FRAME_START}</script>`);
}

/** The page's CSP, framed by Pi Roam's own page and by the request's framer (a shell around that page). */
function pageHeaders(framer: string | undefined): Readonly<Record<string, string>> {
	if (framer === undefined)
		return { "Content-Security-Policy": `${PAGE_CSP}; frame-ancestors 'self'`, "X-Frame-Options": "SAMEORIGIN" };
	return { "Content-Security-Policy": `${PAGE_CSP}; frame-ancestors 'self' ${framer}` };
}
