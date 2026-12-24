// Keys as people and agents name them, turned into what Chromium's `Input.dispatchKeyEvent` takes.

import type { CdpObject } from "./cdp.ts";

/** The modifiers' bits, by the names a key press may start with. */
const MODIFIERS: Readonly<Record<string, number>> = {
	alt: 1,
	option: 1,
	control: 2,
	ctrl: 2,
	meta: 4,
	command: 4,
	cmd: 4,
	shift: 8,
};

/** The named keys' `key`, by lower-cased name, with the key code a page reads. */
const NAMED: Readonly<Record<string, readonly [key: string, keyCode: number]>> = {
	backspace: ["Backspace", 8],
	tab: ["Tab", 9],
	enter: ["Enter", 13],
	return: ["Enter", 13],
	escape: ["Escape", 27],
	esc: ["Escape", 27],
	space: [" ", 32],
	pageup: ["PageUp", 33],
	pagedown: ["PageDown", 34],
	end: ["End", 35],
	home: ["Home", 36],
	arrowleft: ["ArrowLeft", 37],
	arrowup: ["ArrowUp", 38],
	arrowright: ["ArrowRight", 39],
	arrowdown: ["ArrowDown", 40],
	insert: ["Insert", 45],
	delete: ["Delete", 46],
	...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, [`F${i + 1}`, 112 + i] as const])),
};

/** A key press: its key as pages read it, its physical code, its key code, and the modifiers held. */
export type KeyPress = {
	readonly key: string;
	readonly code: string;
	readonly keyCode: number;
	readonly modifiers: number;
};

/** The key press `text` names (`Enter`, `Control+A`, `+`), or none when it names no key. */
export function keyPressOf(text: string): KeyPress | undefined {
	// The key is what follows the last `+` that separates: `Control++` is Control and the plus key.
	const cut = text.length > 1 ? text.lastIndexOf("+", text.length - 2) : -1;
	const held = cut === -1 ? [] : text.slice(0, cut).split("+");
	const name = text.slice(cut + 1);
	let modifiers = 0;
	for (const each of held) {
		const bit = MODIFIERS[each.trim().toLowerCase()];
		if (bit === undefined) return undefined;
		modifiers |= bit;
	}
	const named = NAMED[name.toLowerCase()];
	if (named !== undefined) {
		const [key, keyCode] = named;
		return { key, code: key === " " ? "Space" : key, keyCode, modifiers };
	}
	if ([...name].length !== 1) return undefined;
	const shifted = (modifiers & 8) !== 0;
	const key = shifted ? name.toUpperCase() : modifiers !== 0 ? name.toLowerCase() : name;
	const upper = name.toUpperCase();
	if (/^[A-Z]$/.test(upper)) return { key, code: `Key${upper}`, keyCode: upper.charCodeAt(0), modifiers };
	if (/^[0-9]$/.test(name)) return { key, code: `Digit${name}`, keyCode: name.charCodeAt(0), modifiers };
	return { key, code: "", keyCode: 0, modifiers };
}

/** The `Input.dispatchKeyEvent` parameters of `press` going `does`. */
export function keyEvent(press: KeyPress, does: "down" | "up"): CdpObject {
	const { key, code, keyCode, modifiers } = press;
	const named = { key, code, modifiers, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
	if (does === "up") return { type: "keyUp", ...named };
	// A key held with Alt, Control or Meta is a shortcut, never text.
	const text = (modifiers & 7) !== 0 ? undefined : key === "Enter" ? "\r" : [...key].length === 1 ? key : undefined;
	return text === undefined ? { type: "rawKeyDown", ...named } : { type: "keyDown", text, ...named };
}
