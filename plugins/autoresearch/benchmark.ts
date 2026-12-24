// Runs an experiment's commands and reads their metrics: `METRIC name=number` lines, the median of several runs, and the
// command's own wall time as `seconds`.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { DETAIL_MAX, MAX_SECONDARY_METRICS, type MetricValue, SECONDS_METRIC } from "./contract.ts";
import { median, rounded } from "./judge.ts";

/** The most of a command's output an answer carries: its end. */
export const OUTPUT_TAIL = 2_000;
/** The longest line read for a metric; a longer one has none. */
const LINE_MAX = 4_096;

// Terminal colours, which test runners print around their results.
const ESCAPES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");
const METRIC_LINE = /^\s*METRIC\s+([A-Za-z0-9_.-]{1,64})\s*=\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*$/;

/** The metric a line of output reports, if any. */
export function parseMetricLine(line: string): MetricValue | undefined {
	const match = METRIC_LINE.exec(line.replace(ESCAPES, ""));
	const value = Number(match?.[2]);
	return match?.[1] !== undefined && Number.isFinite(value) ? { name: match[1], value } : undefined;
}

/** Reads one stream's metrics as its text arrives, however it is cut into chunks. */
class MetricReader {
	#rest = "";
	readonly #found: Map<string, number>;

	constructor(found: Map<string, number>) {
		this.#found = found;
	}

	push(text: string): void {
		const lines = (this.#rest + text).split(/\r?\n/);
		this.#rest = (lines.pop() ?? "").slice(-LINE_MAX - 1);
		for (const line of lines) this.#read(line);
	}

	end(): void {
		this.#read(this.#rest);
		this.#rest = "";
	}

	#read(line: string): void {
		if (line.length > LINE_MAX) return;
		const metric = parseMetricLine(line);
		// A metric printed twice: the last one counts.
		if (metric !== undefined) this.#found.set(metric.name, metric.value);
	}
}

export type CommandRun = {
	/** Why it failed; undefined when it exited 0. */
	readonly failure: string | undefined;
	readonly metrics: ReadonlyMap<string, number>;
	readonly seconds: number;
	readonly output: string;
};

/** Runs `command` in the environment's shell; rejects only when `context` was cancelled. */
export async function runCommand(
	env: ExecutionEnv,
	command: string,
	{ cwd, timeoutSeconds }: { readonly cwd: string; readonly timeoutSeconds: number },
	context: Context,
): Promise<CommandRun> {
	const metrics = new Map<string, number>();
	const readers = { stdout: new MetricReader(metrics), stderr: new MetricReader(metrics) };
	let output = "";
	const started = performance.now();
	const result = await env.exec(
		command,
		{
			cwd,
			timeout: timeoutSeconds,
			onOutput: (text, _context, info) => {
				readers[info.stream].push(text);
				output = (output + text).slice(-OUTPUT_TAIL);
			},
		},
		context,
	);
	const seconds = (performance.now() - started) / 1_000;
	context.abortSignal?.throwIfAborted();
	readers.stdout.end();
	readers.stderr.end();
	const failure = result.ok
		? result.value.exitCode === 0
			? undefined
			: `exited with ${result.value.exitCode}`
		: result.error.code === "timeout"
			? `took longer than ${timeoutSeconds} s`
			: result.error.message;
	return { failure, metrics, seconds, output: output.replace(ESCAPES, "") };
}

export type Measurement =
	| {
			readonly ok: true;
			/** The primary metric of each run. */
			readonly runs: number[];
			readonly secondary: MetricValue[];
			readonly seconds: number;
			readonly output: string;
	  }
	| { readonly ok: false; readonly detail: string; readonly seconds: number; readonly output: string };

/** Runs the benchmark `samples` times and takes each secondary metric's median; the first failed run ends it. */
export async function measure(
	env: ExecutionEnv,
	setup: {
		readonly command: string;
		readonly metric: string;
		/** Secondary metrics that are kept first where there are too many. */
		readonly guarded: readonly string[];
		readonly samples: number;
		readonly cwd: string;
		readonly timeoutSeconds: number;
	},
	context: Context,
): Promise<Measurement> {
	const samples = new Map<string, number[]>();
	let total = 0;
	let output = "";
	for (let sample = 0; sample < setup.samples; sample++) {
		const run = await runCommand(env, setup.command, setup, context);
		total += run.seconds;
		output = run.output;
		if (run.failure !== undefined) {
			return { ok: false, detail: failed("The benchmark", run), seconds: total, output };
		}
		const metrics = new Map([[SECONDS_METRIC, run.seconds], ...run.metrics]);
		if (!metrics.has(setup.metric)) {
			const detail = `The benchmark printed no line "METRIC ${setup.metric}=<number>".`;
			return { ok: false, detail, seconds: total, output };
		}
		for (const [name, value] of metrics) samples.set(name, [...(samples.get(name) ?? []), value]);
	}
	const secondary = [...samples]
		.filter(([name]) => name !== setup.metric)
		.sort(([a], [b]) => Number(setup.guarded.includes(b)) - Number(setup.guarded.includes(a)))
		.slice(0, MAX_SECONDARY_METRICS)
		.map(([name, values]) => ({ name, value: rounded(median(values)) }));
	return { ok: true, runs: samples.get(setup.metric) ?? [], secondary, seconds: total, output };
}

/** A line that names an error (`TypeError: …`, `error: …`): runtimes print a trace or their version after it. */
const ERROR_LINE = /(?:error|exception|panic(?:ked)?|fatal)\b.*:/i;

/** Why `run` failed, with the last line it printed that names an error, or else its last line, kept to a trial's `detail`. */
export function failed(what: string, run: Pick<CommandRun, "failure" | "output">): string {
	const lines = run.output.trim().split("\n");
	const line = (lines.findLast((each) => ERROR_LINE.test(each)) ?? lines.at(-1) ?? "").trim();
	return `${what} ${run.failure}${line === "" ? "." : `: ${line}`}`.slice(0, DETAIL_MAX);
}
