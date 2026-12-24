// A stranger's HTML made fit to show: only what lays out and dresses words stays. Everything that runs, loads, submits
// or leads away goes, and a picture shows only when the message brought it. The frame it shows in keeps all of that out
// a second and a third time (`pages.ts`); what this adds is that nothing is even tried, that what was left out can be
// told, and that a link's address can be read.

import type { ParsedFile } from "./eml.ts";

/** What stays, with its content. Any other element gives way to what is in it. */
const KEPT = new Set(
	(
		"a abbr address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del dfn div dl " +
		"dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nav ol p pre q s samp " +
		"section small span strike strong sub sup table tbody td tfoot th thead time tr tt u ul var wbr"
	).split(" "),
);

/** What goes with everything in it. */
const DROPPED =
	"script,noscript,template,iframe,frame,frameset,object,embed,applet,svg,math,audio,video,canvas,form input,input," +
	"button,select,textarea,link,meta,base,title,style,head,portal";

/** The attributes that stay, on any element. */
const ATTRIBUTES = new Set(
	(
		"align alt bgcolor border cellpadding cellspacing class color colspan dir face height hspace id lang nowrap role " +
		"rowspan size span start style title type valign vspace width"
	).split(" "),
);

/** The pictures a message may bring. No SVG: it is a document of its own. */
const PICTURE = /^image\/(png|jpe?g|gif|webp|bmp)$/i;

/** The most characters of pictures put in one page; the rest count as left out. */
const PICTURES_MAX = 8 * 1024 * 1024;
/** The longest HTML shown. */
const HTML_MAX = 2 * 1024 * 1024;

/**
 * `css` without what loads: `@import`, and every address in it but a picture written out whole (`data:`). A letter or
 * mark hidden behind an escape is read first, as a browser would.
 */
export function stillCss(css: string): string {
	return css
		.replace(/\/\*[\s\S]*?(\*\/|$)/g, " ")
		.replace(/\\(?:([0-9a-f]{1,6})[ \t\n\r\f]?|([^0-9a-f\n]))/gi, (whole, hex: string | undefined, mark: string) => {
			const char = hex === undefined ? mark : String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10ffff));
			return /^[a-z0-9@()_-]$/i.test(char) ? char : whole;
		})
		.replace(/@import\b[^;]*(;|$)/gi, " ")
		.replace(/\burl\(\s*(?!["']?data:image\/(?:png|jpe?g|gif|webp|bmp)[;,])/gi, "none(")
		.replace(/(?:-webkit-)?\b(?:image-set|cross-fade|image|src)\(/gi, "none(");
}

/** The frame's own dress: mail is written for a white page (the frame is one), and its own background covers it. */
const BASE =
	"html{color:#1a1a1a;color-scheme:light}body{margin:12px;font:14px/1.5 system-ui,sans-serif;" +
	"overflow-wrap:anywhere}img,table{max-width:100%}a{color:#0b57d0;text-decoration:underline}" +
	"blockquote{margin-inline:0;padding-inline-start:12px;border-inline-start:2px solid #ccc}";

/** A page to frame, and how many pictures were left out of it; `undefined` for HTML too long to show. */
export type SafePage = { readonly html: string; readonly leftOut: number };

/** `html` as a page of its own, with the pictures `files` holds for it. */
export function safePage(html: string, files: readonly ParsedFile[]): SafePage | undefined {
	if (html.length > HTML_MAX) return undefined;
	// Parsed as a document nothing belongs to: no script of it runs, and nothing loads.
	const doc = new DOMParser().parseFromString(html, "text/html");
	const styles = [...doc.querySelectorAll("style")].map((style) => style.textContent).join("\n");
	for (const element of doc.querySelectorAll(DROPPED)) element.remove();

	const pictures = new Map(
		files.flatMap((file) => (file.cid === "" ? [] : [[file.cid.toLowerCase(), file] as const])),
	);
	let leftOut = 0;
	let size = 0;
	const picture = (source: string): string | undefined => {
		if (/^data:/i.test(source)) {
			const [, type] = /^data:([^;,]+)/i.exec(source) ?? [];
			return PICTURE.test(type ?? "") && size + source.length <= PICTURES_MAX ? source : undefined;
		}
		const cid = /^cid:(.+)$/i.exec(source)?.[1];
		const file = cid === undefined ? undefined : pictures.get(decoded(cid).toLowerCase());
		if (file === undefined || !PICTURE.test(file.mimeType)) return undefined;
		if (size + (file.bytes.length * 4) / 3 > PICTURES_MAX) return undefined;
		return `data:${file.mimeType.toLowerCase()};base64,${base64(file.bytes)}`;
	};

	for (const element of doc.body.querySelectorAll("*")) {
		const name = element.localName;
		if (!KEPT.has(name)) {
			element.replaceWith(...element.childNodes);
			continue;
		}
		const source = name === "img" ? (element.getAttribute("src") ?? "").trim() : "";
		const href = name === "a" ? (element.getAttribute("href") ?? "").trim() : "";
		strip(element);
		if (name === "img") {
			const shown = picture(source);
			if (shown === undefined) leftOut += 1;
			else {
				size += shown.length;
				element.setAttribute("src", shown);
			}
		}
		// A link leads nowhere from here; its address is what matters, and shows on pointing at it.
		if (/^(https?|mailto):/i.test(href)) element.setAttribute("title", href);
	}
	strip(doc.body);
	// In a style element text ends only at its own closing tag, which parsed text can't hold; one made here can't either.
	const own = stillCss(styles).replaceAll("<", "\\3c ");
	return {
		html: `<!doctype html><html><head><meta charset="utf-8"><style>${BASE}</style><style>${own}</style></head>${doc.body.outerHTML}</html>`,
		leftOut,
	};
}

function strip(element: Element): void {
	for (const { name } of [...element.attributes]) if (!ATTRIBUTES.has(name)) element.removeAttribute(name);
	const style = element.getAttribute("style");
	if (style !== null) element.setAttribute("style", stillCss(style));
}

function decoded(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

/** `bytes` as base64, in steps a call's arguments can hold. */
export function base64(bytes: Uint8Array): string {
	let binary = "";
	for (let at = 0; at < bytes.length; at += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
	}
	return btoa(binary);
}
