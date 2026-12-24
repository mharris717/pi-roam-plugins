// `process` and `inpaint` on a real folder, without a session: each step's pixels, the formats both ways, the same bytes
// on every run, and what is refused before a file is touched.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type ImageContent, type Models, NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { TypedModelAccess } from "@earendil-works/pi-roam/v1/worker/providers";
import type { ProcessArgs } from "../args.ts";
import { formatOf, framesIn, ImageEngine } from "../engine.ts";
import { type Frame, parseColor, type Rgba, solid } from "../frame.ts";
import type { RunImageJob } from "../image-threads.ts";
import { inpaintImage } from "../inpaint.ts";
import { doJob, type MadeBy } from "../jobs.ts";
import { MAX_SIDE, type OutputFormat } from "../limits.ts";
import { processImage } from "../process.ts";
import { feathered, markedBox, regionAround } from "../region.ts";
import { settledSvg } from "../svg-values.ts";
import { bundledFamilies } from "../text.ts";

const engine = new ImageEngine(createRequire(import.meta.url).resolve);
/** The thread's work done here, for speed; `threads.test.ts` runs real threads. */
const here: RunImageJob = async (job) => (await doJob(engine, job)) as MadeBy<typeof job>;
const RED: Rgba = [255, 0, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];
const CLEAR: Rgba = [0, 0, 0, 0];

let folder: string;
let env: NodeExecutionEnv;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "images-test-"));
	env = new NodeExecutionEnv({ cwd: folder });
});
afterEach(() => rm(folder, { recursive: true, force: true }));

/** A picture whose pixel at (x, y) is `color(x, y)`. */
function painted(width: number, height: number, color: (x: number, y: number) => Rgba): Frame {
	const rgba = new Uint8Array(width * height * 4);
	for (let at = 0; at < width * height; at++) rgba.set(color(at % width, Math.floor(at / width)), at * 4);
	return { width, height, rgba, delayMs: 0 };
}

async function put(name: string, frames: Frame | readonly Frame[], format: OutputFormat = "png"): Promise<string> {
	const list = Array.isArray(frames) ? (frames as readonly Frame[]) : [frames as Frame];
	await writeFile(join(folder, name), await engine.encode({ frames: list }, format, { background: RED }));
	return name;
}

const bytesOf = async (name: string) => new Uint8Array(await readFile(join(folder, name)));
const pictureIn = async (name: string) => engine.decode(await bytesOf(name), name);
const run = (args: ProcessArgs) => processImage(here, env, args, context);
const pixel = ({ rgba, width }: Frame, x: number, y: number) => [...rgba.subarray((y * width + x) * 4).subarray(0, 4)];

/** Red left half, blue right half, one green pixel at the top left. */
const flag = (width = 8, height = 4) =>
	painted(width, height, (x, y) => (x === 0 && y === 0 ? [0, 255, 0, 255] : x < width / 2 ? RED : BLUE));

describe("steps", () => {
	/** `flag` after `steps`. */
	const after = async (...steps: NonNullable<ProcessArgs["steps"]>) => {
		await put("in.png", flag());
		await run({ input: "in.png", output: "out.png", steps });
		const [frame] = (await pictureIn("out.png")).frames;
		return frame!;
	};

	it("crops to the box and refuses one that reaches outside", async () => {
		const frame = await after({ op: "crop", x: 3, y: 1, width: 2, height: 2 });
		assert.deepEqual([frame.width, frame.height, pixel(frame, 0, 0), pixel(frame, 1, 0)], [2, 2, RED, BLUE]);
		await assert.rejects(
			run({ input: "in.png", output: "x.png", steps: [{ op: "crop", x: 7, y: 0, width: 2, height: 1 }] }),
			/reaches outside the 8x4 image/,
		);
	});

	it("rotates clockwise", async () => {
		const quarter = await after({ op: "rotate", degrees: 90 });
		assert.deepEqual([quarter.width, quarter.height, pixel(quarter, 3, 0)], [4, 8, [0, 255, 0, 255]]);
	});

	it("rotates by three quarters", async () => {
		assert.deepEqual(pixel(await after({ op: "rotate", degrees: 270 }), 0, 7), [0, 255, 0, 255]);
	});

	it("flips on either axis", async () => {
		assert.deepEqual(pixel(await after({ op: "flip", axis: "horizontal" }), 7, 0), [0, 255, 0, 255]);
	});

	it("resizes to one side, keeping the shape", async () => {
		const frame = await after({ op: "resize", width: 16 });
		assert.deepEqual([frame.width, frame.height], [16, 8]);
	});

	it("fits, fills, covers and pads into a box", async () => {
		const sized = async (fit: "inside" | "cover" | "contain" | "fill") => {
			await rm(join(folder, "out.png"), { force: true });
			return after({ op: "resize", width: 4, height: 4, fit });
		};
		const inside = await sized("inside");
		assert.deepEqual([inside.width, inside.height], [4, 2]);
		for (const fit of ["cover", "contain", "fill"] as const) {
			const frame = await sized(fit);
			assert.deepEqual([frame.width, frame.height], [4, 4], fit);
			// Only `contain` leaves bars, transparent when no background is named.
			assert.equal(pixel(frame, 2, 0)[3], fit === "contain" ? 0 : 255, fit);
		}
	});

	it("never scales up with enlarge: false", async () => {
		const frame = await after({ op: "resize", width: 80, height: 80, enlarge: false });
		assert.deepEqual([frame.width, frame.height], [8, 4]);
	});

	it("draws an image on top at its place and opacity", async () => {
		await put("top.png", solid(2, 2, BLUE));
		const frame = await after({ op: "composite", image: "top.png", x: 1, y: 1, opacity: 0.5 });
		assert.deepEqual(pixel(frame, 1, 1), [127, 0, 128, 255]);
		assert.deepEqual(pixel(frame, 3, 3), RED);
	});

	it("hides what the mask leaves black, and refuses a mask of another size", async () => {
		await put(
			"mask.png",
			painted(8, 4, (x) => (x < 4 ? [255, 255, 255, 255] : [0, 0, 0, 255])),
		);
		const frame = await after({ op: "mask", mask: "mask.png" });
		assert.deepEqual([pixel(frame, 2, 2)[3], pixel(frame, 6, 2)[3]], [255, 0]);
		await put("small.png", solid(2, 2, RED));
		await assert.rejects(
			run({ input: "in.png", output: "x.png", steps: [{ op: "mask", mask: "small.png" }] }),
			/must be the same size/,
		);
	});
});

describe("steps that recolour, filter and redraw", () => {
	const after = async (frame: Frame, ...steps: NonNullable<ProcessArgs["steps"]>) => {
		await put("in.png", frame);
		await run({ input: "in.png", output: "out.png", overwrite: true, steps });
		return (await pictureIn("out.png")).frames[0]!;
	};
	const one = (color: Rgba) => solid(4, 4, color);

	it("trims the border like the corner, and refuses to leave nothing", async () => {
		const framed = painted(9, 7, (x, y) => (x >= 2 && x < 5 && y >= 3 && y < 5 ? RED : [250, 250, 250, 255]));
		const frame = await after(framed, { op: "trim" });
		assert.deepEqual([frame.width, frame.height, ...pixel(frame, 0, 0)], [3, 2, ...RED]);
		await assert.rejects(after(one(RED), { op: "trim" }), /trim would leave nothing/);
	});

	it("extends each side", async () => {
		const frame = await after(one(RED), { op: "extend", top: 1, left: 2, background: "#0000ff" });
		assert.deepEqual([frame.width, frame.height], [6, 5]);
		assert.deepEqual([pixel(frame, 1, 4), pixel(frame, 2, 1)], [[...BLUE], [...RED]]);
	});

	it("rotates by any angle on a grown canvas, and by a quarter pixel for pixel", async () => {
		const square = solid(20, 20, RED);
		const frame = await after(square, { op: "rotate", degrees: 45 });
		assert.deepEqual([frame.width, frame.height], [29, 29]);
		assert.deepEqual([pixel(frame, 0, 0)[3], pixel(frame, 14, 14)], [0, [...RED]]);
		assert.deepEqual(
			(await after(flag(), { op: "rotate", degrees: -90 })).rgba,
			(await after(flag(), { op: "rotate", degrees: 270 })).rgba,
		);
	});

	it("turns the same way at any angle as by a quarter", async () => {
		const wide = painted(40, 20, (x) => (x < 20 ? RED : BLUE));
		const frame = await after(wide, { op: "rotate", degrees: 80 });
		// Clockwise: the left half comes out on top.
		assert.deepEqual(pixel(frame, frame.width >> 1, 6), [...RED]);
		assert.deepEqual(pixel(frame, frame.width >> 1, frame.height - 7), [...BLUE]);
	});

	it("shears by a matrix and refuses a flat one", async () => {
		const frame = await after(solid(10, 10, RED), { op: "affine", matrix: [1, 0.5, 0, 1] });
		assert.deepEqual([frame.width, frame.height], [15, 10]);
		await assert.rejects(after(one(RED), { op: "affine", matrix: [1, 1, 1, 1] }), /flattens the image/);
	});

	it("covers a box with fit outside, uncut", async () => {
		const frame = await after(solid(40, 20, RED), { op: "resize", width: 10, height: 10, fit: "outside" });
		assert.deepEqual([frame.width, frame.height], [20, 10]);
	});

	it("puts an image at its gravity, moved by x and y", async () => {
		await put("dot.png", solid(1, 1, BLUE));
		const frame = await after(one(RED), { op: "composite", image: "dot.png", gravity: "southeast", x: -1 });
		assert.deepEqual([pixel(frame, 2, 3), pixel(frame, 3, 3)], [[...BLUE], [...RED]]);
	});

	it("writes text at its gravity, its characters escaped", async () => {
		const frame = await after(solid(200, 60, [0, 0, 0, 255]), {
			op: "text",
			text: "<b> & \u0001co",
			size: 20,
			gravity: "northwest",
		});
		const lit = (fromX: number, fromY: number) => {
			for (let y = fromY; y < fromY + 30; y++) {
				for (let x = fromX; x < fromX + 100; x++) if (pixel(frame, x, y)[0]! > 200) return true;
			}
			return false;
		};
		assert.deepEqual([lit(0, 0), lit(100, 30)], [true, false]);
	});

	it("clears a colour, takes a channel, and shows alpha as a mask", async () => {
		const half = painted(4, 4, (x) => (x < 2 ? [255, 255, 255, 255] : RED));
		assert.deepEqual(pixel(await after(half, { op: "clear" }), 0, 0)[3], 0);
		assert.deepEqual(pixel(await after(half, { op: "clear" }), 3, 0), [...RED]);
		assert.deepEqual(pixel(await after(half, { op: "channel", channel: "green" }), 3, 0), [0, 0, 0, 255]);
		assert.deepEqual(
			pixel(await after(one([9, 9, 9, 128]), { op: "channel", channel: "alpha" }), 0, 0),
			[128, 128, 128, 255],
		);
	});

	it("adjusts brightness, contrast, gamma, saturation and hue", async () => {
		const grey: Rgba = [100, 100, 100, 255];
		const red = async (...steps: NonNullable<ProcessArgs["steps"]>) =>
			pixel(await after(one(grey), ...steps), 0, 0)[0];
		assert.equal(await red({ op: "adjust", brightness: 1.5 }), 150);
		assert.equal(await red({ op: "adjust", contrast: 2 }), 72);
		assert.equal(await red({ op: "adjust", gamma: 2 }), 160);
		assert.equal(await red({ op: "adjust" }), 100);
		const [r, g, b] = pixel(await after(one(RED), { op: "adjust", saturation: 0 }), 0, 0);
		assert.ok(Math.abs(r! - 76) <= 1 && Math.abs(g! - 76) <= 1 && Math.abs(b! - 76) <= 1, `${r},${g},${b}`);
		const turned = pixel(await after(one([200, 60, 60, 255]), { op: "adjust", hue: 120 }), 0, 0);
		assert.notEqual(turned.indexOf(Math.max(...turned.slice(0, 3))), 0);
	});

	it("greys, inverts, tints, thresholds and stretches", async () => {
		const at = async (color: Rgba, step: NonNullable<ProcessArgs["steps"]>[number]) =>
			pixel(await after(one(color), step), 0, 0);
		assert.deepEqual(await at(RED, { op: "greyscale" }), [76, 76, 76, 255]);
		assert.deepEqual(await at([255, 0, 10, 77], { op: "negate" }), [0, 255, 245, 77]);
		assert.deepEqual(await at([255, 255, 255, 255], { op: "tint", color: "#336699" }), [51, 102, 153, 255]);
		assert.deepEqual(await at([128, 128, 128, 255], { op: "threshold" }), [255, 255, 255, 255]);
		assert.deepEqual(await at([127, 127, 127, 255], { op: "threshold" }), [0, 0, 0, 255]);
		const flat = painted(100, 2, (x) => [100 + (x >> 1), 100 + (x >> 1), 100 + (x >> 1), 255]);
		const wide = await after(flat, { op: "normalize" });
		assert.deepEqual([pixel(wide, 0, 0)[0], pixel(wide, 99, 0)[0]], [0, 255]);
	});

	it("blurs, sharpens, evens out and removes specks, keeping the size", async () => {
		const edge = painted(20, 20, (x) => (x < 10 ? [60, 60, 60, 255] : [180, 180, 180, 255]));
		const blurred = pixel(await after(edge, { op: "blur" }), 9, 10)[0]!;
		assert.ok(blurred > 70 && blurred < 170, `${blurred}`);
		assert.ok(pixel(await after(edge, { op: "sharpen" }), 9, 10)[0]! < 60);
		const speck = painted(9, 9, (x, y) => (x === 4 && y === 4 ? BLUE : RED));
		assert.deepEqual(pixel(await after(speck, { op: "median" }), 4, 4), [...RED]);
		const even = await after(
			painted(64, 64, (x) => [x, x, x, 255]),
			{ op: "clahe", tiles: 4 },
		);
		assert.deepEqual([even.width, even.height], [64, 64]);
	});
});

describe("sheets, frames and facts", () => {
	it("cuts a sprite sheet row by row into an animation, each frame with its delay", async () => {
		const colors = [RED, BLUE, [0, 255, 0, 255], [0, 0, 0, 255]] as const;
		await put(
			"sheet.png",
			painted(8, 8, (x, y) => colors[(x >> 2) + (y >> 2) * 2]!),
		);
		const made = await run({
			input: "sheet.png",
			output: "walk.gif",
			sheet: { columns: 2, rows: 2, count: 3 },
			delay: [50, 200],
		});
		assert.deepEqual([made.width, made.height, made.frames, made.duration], [4, 4, 3, 450]);
		const { frames } = await pictureIn("walk.gif");
		assert.deepEqual(
			frames.map((frame) => [pixel(frame, 1, 1), frame.delayMs]),
			[
				[[...RED], 50],
				[[...BLUE], 200],
				[[0, 255, 0, 255], 200],
			],
		);
		await assert.rejects(run({ input: "sheet.png", output: "x.gif", sheet: { columns: 9 } }), /has no 9 by 1 cells/);
	});

	it("writes every frame to a file of its own, none when one is there", async () => {
		await put("a.gif", [solid(3, 3, RED), solid(3, 3, BLUE)], "gif");
		const made = await run({ input: "a.gif", output: "frames/{n}.png" });
		assert.equal(made.path, undefined);
		assert.deepEqual(
			made.paths?.map((path) => path.slice(folder.length)),
			["/frames/0000.png", "/frames/0001.png"],
		);
		assert.deepEqual(pixel((await pictureIn("frames/0001.png")).frames[0]!, 0, 0), [...BLUE]);
		await rm(join(folder, "frames/0000.png"));
		await assert.rejects(run({ input: "a.gif", output: "frames/{n}.png" }), /0001\.png already exists/);
		assert.deepEqual(await readdir(join(folder, "frames")), ["0001.png"]);
	});

	it("answers what an image is without an output", async () => {
		await put("a.gif", [solid(3, 2, RED), solid(3, 2, CLEAR)], "gif");
		const { bytes, ...facts } = await run({ input: "a.gif" });
		assert.deepEqual(facts, { format: "gif", width: 3, height: 2, frames: 2, duration: 200, alpha: true });
		assert.equal(bytes, (await bytesOf("a.gif")).length);
		assert.deepEqual(await readdir(folder), ["a.gif"]);
		await assert.rejects(run({ input: "a.gif", steps: [{ op: "negate" }] }), /name an output/);
	});
});

describe("formats", () => {
	for (const format of ["png", "jpeg", "webp", "gif", "avif"] as const) {
		it(`writes and reads ${format}, the same bytes each time`, async () => {
			await put("in.png", flag(64, 32));
			const answer = await run({ input: "in.png", output: `one.${format}` });
			await run({ input: "in.png", output: `two.${format}` });
			const one = await bytesOf(`one.${format}`);
			assert.deepEqual(one, await bytesOf(`two.${format}`));
			assert.equal(formatOf(one), format);
			assert.deepEqual([answer.width, answer.height, answer.bytes], [64, 32, one.length]);
			const [frame] = (await pictureIn(`one.${format}`)).frames;
			const [red, green, blue] = pixel(frame!, 12, 16);
			assert.ok(red! > 235 && green! < 25 && blue! < 25, `red is ${red},${green},${blue}`);
		});
	}

	it("draws an SVG sharp at the size asked, its text in the bundled fonts", async () => {
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="#f00"/>
			<text x="1" y="9" font-size="9" font-family="No Such Font">Hi</text></svg>`;
		await writeFile(join(folder, "in.svg"), svg);
		const answer = await run({ input: "in.svg", output: "out.png", svg: { width: 200 } });
		assert.deepEqual([answer.width, answer.height], [200, 100]);
		const [frame] = (await pictureIn("out.png")).frames;
		assert.deepEqual(pixel(frame!, 199, 0), RED);
		let black = 0;
		for (let at = 0; at < frame!.rgba.length; at += 4) if (frame!.rgba[at]! < 40) black++;
		assert.ok(black > 200, `${black} black pixels of text`);
	});

	it("draws serif and monospace text in the bundled fonts, bold and slanted too", async () => {
		const drawn = async (style: string) => {
			const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40"><text x="2" y="30" font-size="24" ${style}>Will iiii</text></svg>`;
			return (await engine.decode(new TextEncoder().encode(svg), "text")).frames[0]!.rgba;
		};
		const sans = await drawn('font-family="sans-serif"');
		const serif = await drawn('font-family="DejaVu Serif"');
		const mono = await drawn('font-family="DejaVu Sans Mono"');
		assert.deepEqual(await drawn('font-family="Georgia, serif"'), serif);
		assert.deepEqual(await drawn(`style="fill:black;font-family:'Fira Code', monospace"`), mono);
		assert.equal(new Set([sans, serif, mono].map((rgba) => Buffer.from(rgba).toString("base64"))).size, 3);
		for (const more of ['font-weight="bold"', 'font-style="italic"']) {
			assert.notDeepEqual(await drawn(`font-family="serif" ${more}`), serif);
			assert.notDeepEqual(
				await drawn(`font-family="serif" ${more}`),
				await drawn(`font-family="sans-serif" ${more}`),
			);
		}
	});

	it("names the bundled fonts in any case, and leaves words and other families alone", () => {
		assert.equal(bundledFamilies('<text font-family="Arial, SERIF">'), '<text font-family="Arial, DejaVu Serif">');
		assert.equal(
			bundledFamilies("<style>text{font-family:Monospace}</style>"),
			"<style>text{font-family:DejaVu Sans Mono}</style>",
		);
		for (const same of [
			'<text font-family="DejaVu Serif">',
			`<text font-family="'serif', Noto Serif">`,
			'<text>write style="font-family: monospace" or font-family="serif"</text>',
		]) {
			assert.equal(bundledFamilies(same), same);
		}
	});

	it("draws an SVG's CSS variables and its light colours, as draw.io writes them", async () => {
		const colour = async (attributes: string, sheet = "") => {
			const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>${sheet}</style><rect width="4" height="4" ${attributes}/></svg>`;
			return pixel((await engine.decode(new TextEncoder().encode(svg), "drawing")).frames[0]!, 2, 2);
		};
		assert.deepEqual(await colour('fill="#ff0000" style="fill: var(--none, #0000ff);"'), BLUE);
		assert.deepEqual(await colour('fill="light-dark(rgb(255, 0, 0), #00f)"'), RED);
		const adaptive =
			"@supports (color: light-dark(#000, #fff)) { #a { --bg: light-dark(#ff0000, var(--dark, #121212)); } }";
		assert.deepEqual(await colour('style="fill: var(--bg, #0000ff)"', adaptive), RED);
		assert.deepEqual(await colour('class="b"', ":root{--c:#00f} .b{fill:var(--c)}"), BLUE);
	});

	it("gives an SVG's variable its last light definition", async () => {
		const colour = async (sheet: string) => {
			const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><style>${sheet} rect{fill:var(--c)}</style><rect width="4" height="4"/></svg>`;
			return pixel((await engine.decode(new TextEncoder().encode(svg), "drawing")).frames[0]!, 2, 2);
		};
		for (const sheet of [
			"@media (prefers-color-scheme: dark){ :root{--c:#fff} } :root{--c:#00f}",
			":root{--c:#00f} .dark{--c:#fff} @media (prefers-color-scheme: dark){ :root{--c:#fff} }",
			"/* --c:#f00; } */ :root{--c:#00f}",
			":root{--c:#f00} :root{--c:#00f}",
		])
			assert.deepEqual(await colour(sheet), BLUE, sheet);
	});

	it("keeps variables that name each other from growing without end", () => {
		const chain = Array.from({ length: 40 }, (_, at) => `--v${at}:${`var(--v${at + 1}) `.repeat(9)};`).join("");
		const small = `<svg><style>:root{${chain}--v40:red}</style><path fill="var(--v0)"/></svg>`;
		assert.ok(settledSvg(small).length < 200_000);
		const wide = `<svg><style>:root{--a:${"x".repeat(4_000)}}</style>${'<path fill="var(--a)"/>'.repeat(20_000)}</svg>`;
		assert.ok(settledSvg(wide).length < 20 * 1024 * 1024);
	});

	it("leaves out draw.io's notice, and what names nothing, itself or words alone", () => {
		const label = '<switch><foreignObject/><text style="fill: #000000">Order</text></switch>';
		const notice =
			'<switch><g requiredFeatures="http://www.w3.org/TR/SVG11/feature#Extensibility"/><a><text>Text is not SVG</text></a></switch>';
		assert.equal(settledSvg(`<svg>${label}${notice}</svg>`), `<svg>${label}</svg>`);
		for (const same of [
			'<svg><path fill="var(--none)"/></svg>',
			'<svg><path fill="var(--none"/></svg>',
			"<svg><text>var(--a, b)</text></svg>",
		]) {
			assert.equal(settledSvg(same), same);
		}
		assert.match(settledSvg('<svg style="--a: var(--a)"><path fill="var(--a)"/></svg>'), /fill="var\(--a\)"/);
	});

	it("refuses a name and a format that disagree", async () => {
		await put("in.png", flag());
		await assert.rejects(run({ input: "in.png", output: "x.png", format: "jpeg" }), /named as png .* says jpeg/);
		assert.equal((await run({ input: "in.png", output: "x.tmp", format: "jpeg" })).format, "jpeg");
	});

	it("puts a JPEG's transparency on the background", async () => {
		await put("in.png", solid(16, 16, CLEAR));
		const { alpha } = await run({ input: "in.png", output: "out.jpg", background: "#0000ff" });
		assert.equal(alpha, false);
		const [frame] = (await pictureIn("out.jpg")).frames;
		assert.ok(pixel(frame!, 8, 8)[2]! > 240);
	});

	it("reads a file by its content, not its name", async () => {
		await put("photo.png", flag(), "jpeg");
		assert.equal((await pictureIn("photo.png")).format, "jpeg");
		await writeFile(join(folder, "notes.png"), "just text");
		await assert.rejects(run({ input: "notes.png", output: "x.png" }), /is no JPEG, PNG, WebP, GIF, AVIF or SVG/);
	});
});

describe("GIFs", () => {
	it("joins a list into an animation, and takes a frame out of it", async () => {
		await put("a.png", solid(6, 6, RED));
		await put("b.png", solid(6, 6, BLUE));
		const answer = await run({ input: ["a.png", "b.png"], output: "ab.gif", delay: 250, loop: 3 });
		assert.equal(answer.frames, 2);
		assert.equal(framesIn(await bytesOf("ab.gif"), "gif"), 2);
		const { frames } = await pictureIn("ab.gif");
		assert.deepEqual(
			frames.map((frame) => frame.delayMs),
			[250, 250],
		);
		await run({ input: "ab.gif", output: "second.png", frame: 1 });
		assert.deepEqual(pixel((await pictureIn("second.png")).frames[0]!, 2, 2), BLUE);
		await assert.rejects(run({ input: "ab.gif", output: "x.png", frame: 2 }), /no frame 2: the image has 2/);
	});

	it("keeps how often an animation plays, unless told", async () => {
		await put("a.png", solid(6, 6, RED));
		await put("b.png", solid(6, 6, BLUE));
		for (const loop of [0, 1, 3]) {
			await run({ input: ["a.png", "b.png"], output: "in.gif", loop, overwrite: true });
			await run({ input: "in.gif", output: "out.gif", overwrite: true });
			assert.equal((await pictureIn("out.gif")).loop, loop);
		}
		await run({ input: "in.gif", output: "out.gif", loop: 0, overwrite: true });
		assert.equal((await pictureIn("out.gif")).loop, 0);
	});

	it("keeps an animation's holes, each frame alone", async () => {
		await put(
			"a.png",
			painted(6, 6, (x) => (x < 3 ? RED : CLEAR)),
		);
		await put(
			"b.png",
			painted(6, 6, (x) => (x < 3 ? CLEAR : BLUE)),
		);
		await run({ input: ["a.png", "b.png"], output: "ab.gif", steps: [{ op: "resize", width: 12 }] });
		const [, second] = (await pictureIn("ab.gif")).frames;
		assert.deepEqual([pixel(second!, 1, 6)[3], pixel(second!, 10, 6)], [0, BLUE]);
	});

	it("refuses frames of different sizes, naming the file", async () => {
		await put("a.png", solid(6, 6, RED));
		await put("b.png", solid(5, 6, RED));
		await assert.rejects(run({ input: ["a.png", "b.png"], output: "x.gif" }), /frames differ in size: b\.png/);
	});
});

describe("files", () => {
	it("refuses a file that is there without overwrite, and leaves it as it was", async () => {
		await put("in.png", flag());
		const before = await bytesOf("in.png");
		await assert.rejects(run({ input: "in.png", output: "in.png" }), /already exists.*overwrite: true/);
		assert.deepEqual(await bytesOf("in.png"), before);
		await run({ input: "in.png", output: "in.png", overwrite: true, steps: [{ op: "resize", width: 4 }] });
		assert.equal((await pictureIn("in.png")).frames[0]!.width, 4);
	});

	it("makes a missing folder and leaves nothing beside the file", async () => {
		await put("in.png", flag());
		await run({ input: "in.png", output: "new/deep/out.webp" });
		assert.deepEqual(await readdir(join(folder, "new/deep")), ["out.webp"]);
	});

	it("reads through a link, and refuses a folder, a missing file and an SVG target", async () => {
		await put("in.png", flag());
		await symlink(join(folder, "in.png"), join(folder, "link.png"));
		assert.equal((await run({ input: "link.png", output: "out.png" })).width, 8);
		await assert.rejects(run({ input: ".", output: "x.png" }), /is no file/);
		await assert.rejects(run({ input: "none.png", output: "x.png" }), /none\.png/);
		await assert.rejects(run({ input: "in.png", output: "x.svg" }), /SVG is read, never written/);
	});

	it("refuses a broken file and one past the limits, by its header", async () => {
		await put("in.png", flag());
		const bytes = await bytesOf("in.png");
		await writeFile(join(folder, "cut.png"), bytes.subarray(0, 40));
		await assert.rejects(run({ input: "cut.png", output: "x.png" }), /cut\.png can't be read/);
		await assert.rejects(
			run({
				input: "in.png",
				output: "x.png",
				steps: [{ op: "resize", width: MAX_SIDE, height: MAX_SIDE, fit: "fill" }],
			}),
			/megapixels/,
		);
		await writeFile(join(folder, "huge.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="90000" height="10"/>');
		await assert.rejects(run({ input: "huge.svg", output: "x.png" }), /at most 16384/);
	});
});

describe("a region", () => {
	it("is the marked box with context, in a model's shape, inside the image", () => {
		const white = new Uint8Array(100 * 60);
		for (let y = 10; y < 20; y++) white.fill(255, y * 100 + 5, y * 100 + 15);
		const marked = markedBox(white, 100);
		assert.deepEqual(marked, { x: 5, y: 10, width: 10, height: 10 });
		assert.deepEqual(regionAround(marked, 8, 100, 60), { x: 0, y: 2, width: 26, height: 26, aspect: "1:1" });
		assert.throws(() => markedBox(new Uint8Array(100), 10), /the mask marks nothing/);
	});

	it("softens inwards alone", () => {
		const white = new Uint8Array(30 * 30);
		for (let y = 8; y < 22; y++) white.fill(255, y * 30 + 8, y * 30 + 22);
		const soft = feathered(white, 30, 4);
		for (const [at, value] of soft.entries()) assert.ok(value <= white[at]!);
		assert.equal(soft[15 * 30 + 15], 255);
		assert.ok(soft[15 * 30 + 8]! < 128);
	});
});

describe("inpaint", () => {
	type Call = Parameters<Models["generateImages"]>;
	/** A model answering `made` (none: an error), its calls kept. */
	function model(made: Frame | undefined, input: readonly string[] = ["text", "image"]) {
		const calls: Call[] = [];
		const typed = { model: async () => ({ input }) } as unknown as TypedModelAccess;
		const generateImages = async (...call: Call) => {
			calls.push(call);
			if (made === undefined) return { stopReason: "error", errorMessage: "No credit", output: [] };
			const data = await engine.encode({ frames: [made] }, "png", { background: RED });
			return {
				stopReason: "stop",
				output: [{ type: "image", mimeType: "image/png", data: Buffer.from(data).toString("base64") }],
			};
		};
		return { calls, source: { typed, models: { generateImages } as unknown as Pick<Models, "generateImages"> } };
	}
	const args = {
		provider: ids.thing("p1") as never,
		model: ids.model("m1"),
		image: "photo.png",
		mask: "mask.png",
		prompt: "a red kite",
		output: "out.png",
	};
	/** A noisy photo and a mask of a square at (40, 30), 20 a side. */
	async function files() {
		const photo = painted(120, 80, (x, y) => [(x * 7) % 256, (y * 11) % 256, (x * y) % 256, 255]);
		await put("photo.png", photo);
		const marked = (x: number, y: number) => x >= 40 && x < 60 && y >= 30 && y < 50;
		await put(
			"mask.png",
			painted(120, 80, (x, y) => (marked(x, y) ? [255, 255, 255, 255] : [0, 0, 0, 255])),
		);
		return { photo, marked };
	}

	it("changes the marked pixels and keeps every other one exactly", async () => {
		const { photo, marked } = await files();
		const { source, calls } = model(solid(64, 64, RED));
		const { answer } = await inpaintImage(here, env, source, args, context);
		assert.equal(answer.stopReason, "stop");
		const [out] = (await pictureIn("out.png")).frames;
		for (let y = 0; y < 80; y++) {
			for (let x = 0; x < 120; x++) if (!marked(x, y)) assert.deepEqual(pixel(out!, x, y), pixel(photo, x, y));
		}
		assert.deepEqual(pixel(out!, 50, 40), RED);
		// The model saw the region and its mask, both of the region's size, and the person's words.
		const [, request, options] = calls[0]!;
		const [text, image, mask] = request.input;
		assert.match((text as { text: string }).text, /a red kite/);
		assert.equal(options?.aspectRatio, "4:3");
		for (const part of [image, mask]) {
			const [seen] = (await engine.decode(Buffer.from((part as ImageContent).data, "base64"), "sent")).frames;
			assert.deepEqual([seen!.width, seen!.height], [answer.region!.width, answer.region!.height]);
		}
	});

	it("keeps an opaque photo opaque when the answer is transparent", async () => {
		const { photo } = await files();
		await inpaintImage(here, env, model(solid(4, 4, CLEAR)).source, args, context);
		assert.deepEqual((await pictureIn("out.png")).frames[0]!.rgba, photo.rgba);
	});

	it("takes the mask of a very long picture, its short side rounded", async () => {
		await put("photo.png", solid(6000, 30, BLUE));
		await put("mask.png", solid(2048, 10, [255, 255, 255, 255]));
		const { answer } = await inpaintImage(here, env, model(solid(64, 64, RED)).source, args, context);
		assert.deepEqual([answer.width, answer.height], [6000, 30]);
	});

	it("answers a provider's failure and writes nothing", async () => {
		await files();
		const { answer } = await inpaintImage(here, env, model(undefined).source, args, context);
		assert.deepEqual(answer, { stopReason: "error", errorMessage: "No credit" });
		assert.deepEqual((await readdir(folder)).sort(), ["mask.png", "photo.png"]);
	});

	it("refuses before the paid call: a file there, an empty mask, another shape, a model without pictures", async () => {
		await files();
		await put("black.png", solid(120, 80, [0, 0, 0, 255]));
		await put("square.png", solid(50, 50, [255, 255, 255, 255]));
		const { source, calls } = model(solid(8, 8, RED));
		const inpaint = (more: Partial<typeof args>, from = source) =>
			inpaintImage(here, env, from, { ...args, ...more }, context);
		await assert.rejects(inpaint({ output: "photo.png" }), /already exists/);
		await assert.rejects(inpaint({ mask: "black.png" }), /marks nothing/);
		await assert.rejects(inpaint({ mask: "square.png" }), /same shape/);
		await assert.rejects(inpaint({}, model(undefined, ["text"]).source), /takes no pictures/);
		assert.equal(calls.length, 0);
	});
});

it("reads the colours the help names, and refuses others", () => {
	assert.deepEqual(parseColor("#f00"), RED);
	assert.deepEqual(parseColor("#0000ff80"), [0, 0, 255, 128]);
	assert.deepEqual(parseColor("transparent"), CLEAR);
	assert.throws(() => parseColor("rebeccapurple"), /is not a colour/);
});
