// The image thread's entry: does the one job it was started with and answers it. Node runs this file as it is, outside
// the facet's build, so nothing it reaches may import Pi Roam but for types.
import { createRequire } from "node:module";
import { parentPort, workerData } from "node:worker_threads";
import { ImageEngine } from "./engine.ts";
import { doJob, type ImageJob, type ImageMade } from "./jobs.ts";
import { ImageRefusal } from "./refusal.ts";

/** What a thread starts with: its job, and the plugin's `package.json`, from where its npm packages are found. */
export type ThreadStart = { readonly job: ImageJob; readonly packageFile: string };
/** What it answers. A refusal crosses as its reason: a thread's message keeps no class. */
export type ThreadAnswer = { readonly made: ImageMade } | { readonly refused: string };

const { job, packageFile } = workerData as ThreadStart;
let answer: ThreadAnswer;
try {
	answer = { made: await doJob(new ImageEngine(createRequire(packageFile).resolve), job) };
} catch (error) {
	if (!(error instanceof ImageRefusal)) throw error;
	answer = { refused: error.why };
}
parentPort?.postMessage(answer);
