// The diagrams the tests share: small drawings as draw.io writes them, and how the tests read one back.

import { deflateRawSync } from "node:zlib";

/** A shape. */
export function shape(id: string, label: string, x = 0, y = 0, more = ""): string {
	return (
		`<mxCell id="${id}" value="${label}" style="rounded=1;" vertex="1" parent="1"${more}>` +
		`<mxGeometry x="${x}" y="${y}" width="120" height="60" as="geometry" /></mxCell>`
	);
}

/** A shape with data of its own, `attributes`. */
export function data(id: string, label: string, attributes: string, x = 0): string {
	return (
		`<object label="${label}" ${attributes} id="${id}"><mxCell style="rounded=1;" vertex="1" parent="1">` +
		`<mxGeometry x="${x}" y="0" width="120" height="60" as="geometry" /></mxCell></object>`
	);
}

/** A connector. */
export function connector(id: string, source: string, target: string): string {
	return (
		`<mxCell id="${id}" value="" edge="1" parent="1" source="${source}" target="${target}">` +
		`<mxGeometry relative="1" as="geometry" /></mxCell>`
	);
}

/** A page's model holding `cells`. */
export function model(...cells: string[]): string {
	return `<mxGraphModel><root><mxCell id="0" /><mxCell id="1" parent="0" />${cells.join("")}</root></mxGraphModel>`;
}

/** A file of one page holding `cells`. */
export function file(...cells: string[]): string {
	return `<mxfile><diagram id="p1" name="Page-1">${model(...cells)}</diagram></mxfile>`;
}

/** `xml` as draw.io's compressed pages hold it. */
export function packed(xml: string): string {
	return deflateRawSync(Buffer.from(encodeURIComponent(xml))).toString("base64");
}

/** An SVG holding `xml`, its picture `picture`. */
export function svg(xml: string, picture = "<rect />"): string {
	const content = xml.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
	return `<svg xmlns="http://www.w3.org/2000/svg" content="${content}">${picture}</svg>`;
}
