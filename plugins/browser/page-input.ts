// What a person does on the live view, as the managed browser takes it (`WatchInput`): places in its viewport, the
// modifiers as Chromium counts them, and an address as people type one.

import { VIEWPORT } from "./contract.ts";
import type { WatchInput } from "./own.ts";

type Modified = Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

/** The modifiers held in `event`, as Chromium counts them. */
export function modifiersOf(event: Modified): number {
	return (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);
}

/** Where a point of the page is in the viewport drawn in `box`. */
export function placeIn(
	box: Pick<DOMRect, "left" | "top" | "width" | "height">,
	at: { readonly clientX: number; readonly clientY: number },
): { readonly x: number; readonly y: number } {
	const along = (offset: number, drawn: number, size: number) =>
		Math.round(Math.min(Math.max(offset / drawn, 0), 1) * size);
	return {
		x: along(at.clientX - box.left, box.width, VIEWPORT.width),
		y: along(at.clientY - box.top, box.height, VIEWPORT.height),
	};
}

/** The key `event` pressed or let go; none for one whose text comes as input (a composition, a phone's keyboard). */
export function keyOf(
	event: Modified & Pick<KeyboardEvent, "key" | "code" | "keyCode" | "isComposing">,
	does: "down" | "up",
): WatchInput | undefined {
	const { key, code, keyCode } = event;
	if (event.isComposing || keyCode === 229 || key === "Unidentified" || key === "Dead" || key === "") return undefined;
	return { type: "key", does, key, code, keyCode: Math.min(keyCode, 255), modifiers: modifiersOf(event) };
}

/** `typed` as an address: with its scheme, `https` for a name left without one, `http` for this machine or an IP. */
export function addressTyped(typed: string): string | undefined {
	const text = typed.trim();
	if (text === "" || /\s/.test(text)) return undefined;
	if (/^https?:\/\//i.test(text)) return URL.canParse(text) ? text : undefined;
	if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) return undefined;
	const plain = /^(localhost|\d+\.\d+\.\d+\.\d+|\[[0-9a-f:]+\])([:/]|$)/i.test(text);
	const url = `${plain ? "http" : "https"}://${text}`;
	return URL.canParse(url) ? url : undefined;
}
