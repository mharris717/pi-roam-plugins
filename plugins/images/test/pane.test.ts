// The Images pane's own arithmetic, without a page: the mask as what was done to it, the loupe's places, the message to
// Pi, and which files count as images.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { isImageName } from "../contract.ts";
import { loupeFrame, loupePicture, moved } from "../loupe.ts";
import { imagesRoute } from "../pane-route.ts";
import { inpaintRequest, stemOf } from "../request.ts";
import {
	boxBetween,
	did,
	drawMask,
	type MaskAct,
	type MaskContext,
	maskSize,
	mayMark,
	NO_MASK,
	redone,
	undone,
} from "../strokes.ts";

const DOT: MaskAct = { kind: "stroke", erase: false, radius: 2, points: [{ x: 5, y: 5 }] };
const LINE: MaskAct = {
	kind: "stroke",
	erase: true,
	radius: 3,
	points: [
		{ x: 1, y: 1 },
		{ x: 4, y: 4 },
	],
};
const BOX: MaskAct = { kind: "box", from: { x: 8, y: 6 }, to: { x: 2, y: 1 } };

/** What a canvas was told, in order: each call with its mode and brush width. */
function recorder() {
	const calls: string[] = [];
	const to = { globalCompositeOperation: "source-over", lineWidth: 0 } as Record<string, unknown>;
	for (const name of ["clearRect", "fillRect", "fill", "stroke"]) {
		to[name] = (...args: number[]) =>
			calls.push(`${to.globalCompositeOperation} ${name}${args.length === 0 ? "" : ` ${args.join(" ")}`}`);
	}
	for (const name of ["arc", "beginPath", "lineTo", "moveTo"]) to[name] = () => {};
	return { calls, to: to as unknown as MaskContext };
}

describe("the mask", () => {
	it("steps back and forward, and a new act drops what was undone", () => {
		const two = did(did(NO_MASK, DOT), LINE);
		const back = undone(two);
		assert.deepEqual([back.done, back.undone], [[DOT], [LINE]]);
		assert.deepEqual(redone(back), two);
		assert.deepEqual(did(back, BOX), { done: [DOT, BOX], undone: [] });
		assert.equal(undone(NO_MASK), NO_MASK);
		assert.equal(redone(two), two);
	});

	it("draws only what follows the last clear", () => {
		const { calls, to } = recorder();
		drawMask(to, [DOT, { kind: "clear" }, DOT, LINE, BOX, { kind: "invert" }], { width: 10, height: 8 }, "red");
		assert.deepEqual(calls, [
			"source-over clearRect 0 0 10 8",
			"source-over fill",
			"destination-out stroke",
			"source-over fillRect 2 1 6 5",
			"source-out fillRect 0 0 10 8",
		]);
	});

	it("knows when nothing can be marked", () => {
		assert.equal(mayMark([]), false);
		assert.equal(mayMark([LINE]), false);
		assert.equal(mayMark([DOT, { kind: "clear" }]), false);
		assert.equal(mayMark([{ kind: "clear" }, BOX]), true);
		assert.equal(mayMark([{ kind: "invert" }]), true);
	});

	it("spans a box whichever way it is dragged, and is painted no larger than a phone's canvas takes", () => {
		assert.deepEqual(boxBetween({ x: 8, y: 6 }, { x: 2, y: 1 }), { x: 2, y: 1, width: 6, height: 5 });
		assert.deepEqual(maskSize(1600, 1067), { width: 1600, height: 1067 });
		assert.deepEqual(maskSize(8192, 4096), { width: 2048, height: 1024 });
	});
});

describe("the loupe", () => {
	const middle = { x: 0.5, y: 0.5 };
	it("shows the same place of two pictures of different sizes", () => {
		const large = loupePicture({ width: 1600, height: 800 }, middle, 1600, 2);
		const small = loupePicture({ width: 400, height: 200 }, middle, 1600, 2);
		assert.deepEqual(small, large);
		assert.deepEqual(large, { width: 3200, height: 1600, left: -1600, top: -800 });
	});

	it("frames less of the picture the more it zooms", () => {
		assert.deepEqual(loupeFrame({ width: 1000, height: 500 }, middle, 2, 100), {
			left: 0.475,
			top: 0.45,
			width: 0.05,
			height: 0.1,
		});
	});

	it("moves with the arrows and stops at the edge", () => {
		assert.deepEqual(moved({ x: 0.99, y: 0 }, "ArrowRight", 0.1), { x: 1, y: 0 });
		assert.deepEqual(moved({ x: 0.5, y: 0 }, "ArrowUp", 0.1), { x: 0.5, y: 0 });
		assert.equal(moved(middle, "a", 0.1), undefined);
	});
});

describe("the message to Pi", () => {
	it("mentions the picture and the mask, and asks for a copy beside the original", () => {
		const parts = inpaintRequest({
			machine: ids.thing("machine") as never,
			image: "/work/shots/a.b.jpg",
			mask: "/uploads/1-mask.png",
			prompt: "  a tree ",
		});
		const words = parts.filter((part) => typeof part === "string").join("|");
		assert.match(words, /: a tree\n\n/);
		assert.match(words, /rcarmo__images__tools__inpaint/);
		assert.match(words, /a\.b-edit\.png in \/work\/shots\. Keep the original/);
		assert.equal(parts.length - words.split("|").length, 2);
	});

	it("takes the last extension off alone", () => {
		assert.deepEqual(["a.b.png", ".png", "a"].map(stemOf), ["a.b", ".png", "a"]);
	});
});

it("shows image files by their extension", () => {
	assert.deepEqual(["a.PNG", "b.jpeg", "c.svg", "d.tiff", ".png", "png"].map(isImageName), [
		true,
		true,
		true,
		false,
		false,
		false,
	]);
});

it("keeps the pane's conversation in the address, and refuses what is none", () => {
	assert.deepEqual(imagesRoute.parse([]), { value: undefined, inner: [] });
	assert.deepEqual(imagesRoute.format(undefined), []);
	assert.equal(imagesRoute.parse(["not a conversation!"]), undefined);
});
