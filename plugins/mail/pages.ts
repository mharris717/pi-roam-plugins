// The page a message's HTML shows in: `GET /x/rcarmo.mail/page/<id>`, in a sandboxed frame. The HTML is a stranger's,
// already made safe on the reader's page (`safe-html.ts`), and is kept from doing anything twice more: the answer's own
// CSP loads nothing from anywhere (no script, no picture but one inside the page) and its `sandbox` gives it an origin
// of its own with no script, form, popup or navigation. A frame's address is all the browser sends for it, so a page
// put here is found by an id nobody can guess, for a minute, in memory only.

import { randomUUID } from "node:crypto";
import {
	allow,
	constant,
	contribute,
	deny,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, type HttpResponse } from "@earendil-works/pi-roam/v1/server";
import { MailPages, PAGE_CHARS } from "./contract.ts";
import { mailPlugin } from "./plugin.ts";

const PAGE_PATH = mailPlugin.route("page");
const LASTS_MS = 60_000;
/** The characters kept for all pages at once: the oldest give way. */
const KEPT_CHARS = 8 * PAGE_CHARS;
/** The pages one reader may have on the way at once. */
const PUTS_MAX = 4;

const CSP =
	"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

/** Serves `MailPages` and its route on `host`. */
export function servePages(host: FacetHost<PiRoamPrincipal>): void {
	const pages = new Map<string, string>();
	const keep = (html: string): string => {
		const id = randomUUID();
		pages.set(id, html);
		let size = 0;
		for (const [old, { length }] of [...pages].toReversed()) {
			size += length;
			if (size > KEPT_CHARS) pages.delete(old);
		}
		setTimeout(() => pages.delete(id), LASTS_MS).unref();
		return `${PAGE_PATH}/${id}`;
	};

	host.serve(
		MailPages,
		() => {
			const coming = new Map<string, string>();
			return {
				put: async ({ page, html, last }) => {
					const whole = (coming.get(page) ?? "") + html;
					coming.delete(page);
					if (whole.length > PAGE_CHARS) throw invalid("args", "mail: the message's page is too large");
					if (last) return keep(whole);
					coming.set(page, whole);
					if (coming.size > PUTS_MAX) coming.delete(coming.keys().next().value!);
					return null;
				},
			};
		},
		{ admit: (_params, { kind }) => constant(kind === "person" ? allow({}) : NOT_PERSON) },
	);

	contribute(host, mailPlugin.id("page-route"), (self) => {
		self.contribute(Http, {
			// Pi's page may frame its own origin.
			csp: { "frame-src": ["'self'"] },
			routes: {
				// Public: a sandboxed frame signs in as nobody. The id in the address is the key.
				[`GET ${PAGE_PATH}/:id`]: { public: true, handler: async (request) => answer(request, pages) },
			},
		});
	});
}

const NOT_PERSON = deny("mail: only a person looks at a page");

function answer(request: HttpRequest, pages: ReadonlyMap<string, string>): HttpResponse {
	const html = pages.get(request.params.id ?? "");
	if (html === undefined) return { kind: "error", status: 404 };
	const bytes = new TextEncoder().encode(html);
	const { framer } = request;
	return {
		kind: "bytes",
		mime: "text/html; charset=utf-8",
		size: bytes.length,
		inline: true,
		read: async (offset, length) => bytes.subarray(offset, offset + length),
		headers: {
			"Cache-Control": "no-store",
			"Referrer-Policy": "no-referrer",
			// The shell around Pi, if there is one, is an ancestor too; `X-Frame-Options` can't name it.
			"Content-Security-Policy": `${CSP}; frame-ancestors 'self'${framer === undefined ? "" : ` ${framer}`}`,
			...(framer === undefined ? { "X-Frame-Options": "SAMEORIGIN" } : {}),
		},
	};
}
