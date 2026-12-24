// The image work off the session worker's own thread, which runs its other conversations: each job gets a thread of its
// own, ended when the call is stopped or takes too long. The thread takes its memory with it, which WebAssembly never
// gives back.
import { Worker } from "node:worker_threads";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ImageJob, ImageMade, MadeBy } from "./jobs.ts";
import { MAX_THREADS, MAX_WORK_MS } from "./limits.ts";
import { ImageRefusal } from "./refusal.ts";
import type { ThreadAnswer, ThreadStart } from "./thread.ts";

/** Does one job; rejects with the call's own reason once it is stopped. */
export type RunImageJob = <J extends ImageJob>(job: J, context: Context) => Promise<MadeBy<J>>;

/** The runner for the plugin whose files `pluginFile` finds. */
export function imageThreads(pluginFile: (path: string) => string, limitMs = MAX_WORK_MS): RunImageJob {
	const waiting: (() => void)[] = [];
	let running = 0;

	/** Waits for a free place; a stopped call leaves the line. */
	async function placed(signal: AbortSignal | undefined): Promise<void> {
		signal?.throwIfAborted();
		if (running < MAX_THREADS) {
			running += 1;
			return;
		}
		await new Promise<void>((resolve, reject) => {
			const go = () => {
				signal?.removeEventListener("abort", stop);
				resolve();
			};
			const stop = () => {
				waiting.splice(waiting.indexOf(go), 1);
				reject(signal?.reason);
			};
			waiting.push(go);
			signal?.addEventListener("abort", stop, { once: true });
		});
	}

	/** Hands the place to the next in line. */
	function left(): void {
		const next = waiting.shift();
		if (next === undefined) running -= 1;
		else next();
	}

	return async <J extends ImageJob>(job: J, { abortSignal }: Context) => {
		await placed(abortSignal);
		try {
			// The thread answers its job's kind (`doJob`).
			return (await threaded(job, pluginFile, limitMs, abortSignal)) as MadeBy<J>;
		} finally {
			left();
		}
	};
}

async function threaded(
	job: ImageJob,
	pluginFile: (path: string) => string,
	limitMs: number,
	signal: AbortSignal | undefined,
): Promise<ImageMade> {
	signal?.throwIfAborted();
	const start: ThreadStart = { job, packageFile: pluginFile("package.json") };
	const thread = new Worker(pluginFile("thread.ts"), { workerData: start, execArgv: [] });
	const settled = new AbortController();
	try {
		return await new Promise<ImageMade>((resolve, reject) => {
			const timer = setTimeout(
				() =>
					reject(
						new ImageRefusal(
							`the work took over ${limitMs / 1000} seconds and was stopped: use a smaller picture or fewer steps`,
						),
					),
				limitMs,
			);
			settled.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
			signal?.addEventListener("abort", () => reject(signal.reason), { once: true, signal: settled.signal });
			thread.once("message", (answer: ThreadAnswer) => {
				if ("made" in answer) resolve(answer.made);
				else reject(new ImageRefusal(answer.refused));
			});
			thread.once("error", reject);
			thread.once("exit", (code) => reject(new Error(`images: the image thread ended with ${code}`)));
		});
	} finally {
		settled.abort();
		await thread.terminate();
	}
}
