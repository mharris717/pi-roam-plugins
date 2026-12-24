// The image work on threads of its own: a photo's colour profile through a fresh engine, the session's thread left free,
// and a job ended by its call, by its time limit and in the line.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ImageEngine } from "../engine.ts";
import { type Frame, parseColor, solid } from "../frame.ts";
import { imageThreads } from "../image-threads.ts";
import type { ImageJob } from "../jobs.ts";
import { OUTPUT_FORMATS, type OutputFormat } from "../limits.ts";

const pluginFile = (path: string) => join(fileURLToPath(new URL("../", import.meta.url)), path);
const engine = new ImageEngine(createRequire(import.meta.url).resolve);
const RED = parseColor("#f00");

/** The sRGB profile Little CMS makes. */
const ICC = new Uint8Array(
	Buffer.from(
		"AAACTGxjbXMEQAAAbW50clJHQiBYWVogB+oADAAYAAAAFgAIYWNzcEFQUEwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPbW" +
			"AAEAAAAA0y1sY21zAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALZGVzYwAAAQgAAAA2" +
			"Y3BydAAAAUAAAABMd3RwdAAAAYwAAAAUY2hhZAAAAaAAAAAsclhZWgAAAcwAAAAUYlhZWgAAAeAAAAAUZ1hZWgAAAfQAAAAU" +
			"clRSQwAAAggAAAAgZ1RSQwAAAggAAAAgYlRSQwAAAggAAAAgY2hybQAAAigAAAAkbWx1YwAAAAAAAAABAAAADGVuVVMAAAAa" +
			"AAAAHABzAFIARwBCACAAYgB1AGkAbAB0AC0AaQBuAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAADAAAAAcAE4AbwAgAGMAbwBw" +
			"AHkAcgBpAGcAaAB0ACwAIAB1AHMAZQAgAGYAcgBlAGUAbAB5WFlaIAAAAAAAAPbWAAEAAAAA0y1zZjMyAAAAAAABDEIAAAXe" +
			"///zJQAAB5MAAP2Q///7of///aIAAAPcAADAblhZWiAAAAAAAABvoAAAOPUAAAOQWFlaIAAAAAAAACSfAAAPhAAAtsNYWVog" +
			"AAAAAAAAYpcAALeHAAAY2XBhcmEAAAAAAAMAAAACZmYAAPKnAAANWQAAE9AAAApbY2hybQAAAAAAAwAAAACj1wAAVHsAAEzN" +
			"AACZmgAAJmYAAA9c",
		"base64",
	),
);

async function job(
	frame: Frame,
	format: OutputFormat,
	steps: Extract<ImageJob, { kind: "process" }>["args"]["steps"] = [],
	input: "png" | "jpeg" = "png",
) {
	const file = await engine.encode({ frames: [frame], icc: ICC }, input, { background: RED });
	return {
		kind: "process",
		args: { input: "in", output: "out", steps },
		files: new Map([["in", file]]),
		output: { format, each: false },
	} as const;
}

/** A job of many seconds. */
const slow = () => job(solid(3000, 2000, RED), "png", [{ op: "blur", sigma: 40 }]);

for (const input of ["png", "jpeg"] as const) {
	it(`keeps a ${input} photo's colour profile, byte for byte, on a fresh engine`, async () => {
		const run = imageThreads(pluginFile);
		await Promise.all(
			OUTPUT_FORMATS.filter((format) => format !== "gif").map(async (format) => {
				const { files } = await run(await job(solid(1600, 1200, RED), format, [], input), context);
				const { icc, frames } = await engine.decode(files[0]!, "out");
				assert.deepEqual(icc, ICC, format);
				assert.equal(frames[0]!.width, 1600);
			}),
		);
	});
}

it("leaves the calling thread free, and ends at once when the call is stopped", async () => {
	const run = imageThreads(pluginFile);
	const stop = new AbortController();
	const work = run(await slow(), { ...context, abortSignal: stop.signal });
	const started = performance.now();
	setTimeout(() => stop.abort(new Error("stopped by the person")), 300);
	await assert.rejects(work, /stopped by the person/);
	assert.ok(performance.now() - started < 2000);
});

it("ends work past the time limit, and says so", async () => {
	await assert.rejects(imageThreads(pluginFile, 200)(await slow(), context), /took over 0\.2 seconds and was stopped/);
});

it("runs two jobs at once, and lets one waiting be stopped without a thread", async () => {
	const run = imageThreads(pluginFile);
	const [first, third] = [new AbortController(), new AbortController()];
	const under = (stop: AbortController) => ({ ...context, abortSignal: stop.signal });
	const work = await slow();
	const busy = [run(work, under(first)), run(work, under(first))].map((one) => assert.rejects(one, /enough/));
	const waiting = run(work, under(third));
	third.abort(new Error("not needed"));
	await assert.rejects(waiting, /not needed/);
	const next = run(await job(solid(4, 4, RED), "webp"), context);
	first.abort(new Error("enough"));
	await Promise.all(busy);
	assert.equal((await next).facts.width, 4);
});

it("answers a refusal of the thread as one", async () => {
	const broken = { ...(await job(solid(4, 4, RED), "png")), files: new Map([["in", new Uint8Array(20)]]) };
	await assert.rejects(imageThreads(pluginFile)(broken, context), /^Error: images: in is no JPEG/);
});
