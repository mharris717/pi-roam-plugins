import assert from "node:assert/strict";
import { it } from "node:test";
import { addressTyped, keyOf, placeIn } from "../page-input.ts";

it("reads an address as people type one, and nothing else", () => {
	const cases: readonly (readonly [string, string | undefined])[] = [
		["example.com/a?b=c", "https://example.com/a?b=c"],
		[" http://example.com ", "http://example.com"],
		["localhost:3000", "http://localhost:3000"],
		["192.168.1.4/admin", "http://192.168.1.4/admin"],
		["[::1]:8080", "http://[::1]:8080"],
		["example.com:8443", "https://example.com:8443"],
		["", undefined],
		["two words", undefined],
		["file:///etc/passwd", undefined],
		["javascript:alert(1)", undefined],
		["http://", undefined],
	];
	for (const [typed, url] of cases) assert.equal(addressTyped(typed), url, typed);
});

it("places a pointer in the viewport, whatever size it is drawn at", () => {
	const box = { left: 10, top: 20, width: 640, height: 400 };
	assert.deepEqual(placeIn(box, { clientX: 330, clientY: 220 }), { x: 640, y: 400 });
	assert.deepEqual(placeIn(box, { clientX: 0, clientY: 9999 }), { x: 0, y: 800 });
});

it("leaves keys whose text comes as input to the input", () => {
	const held = { altKey: false, ctrlKey: true, metaKey: false, shiftKey: true, isComposing: false };
	const key = { type: "key", does: "down", key: "A", code: "KeyA", keyCode: 65, modifiers: 10 };
	assert.deepEqual(keyOf({ ...held, key: "A", code: "KeyA", keyCode: 65 }, "down"), key);
	assert.equal(keyOf({ ...held, key: "Process", code: "", keyCode: 229 }, "down"), undefined);
	assert.equal(keyOf({ ...held, key: "a", code: "KeyA", keyCode: 65, isComposing: true }, "down"), undefined);
});
