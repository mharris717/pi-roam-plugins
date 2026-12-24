import type { JsonValue } from "@earendil-works/pi-roam/v1";

/** An experiment's make input: 100 ms, lower is better, three trials. */
export const INPUT: { readonly [field: string]: JsonValue } = {
	objective: "Make the parser faster without changing its output.",
	command: "sh bench.sh",
	checks: "sh check.sh",
	metric: { name: "ms", unit: "ms", direction: "lower" },
	samples: 1,
	minImprovement: 5,
	confirm: true,
	guards: [{ name: "rss_mb", direction: "lower", limit: 55 }],
	scope: [],
	protect: ["bench.sh"],
	maxTrials: 3,
	timeoutSeconds: 60,
	machine: "m1",
	repository: "/repo",
	folder: "/repo/.autoresearch/parser-1",
	subfolder: "",
	branch: "autoresearch/parser-1",
	base: "1111111111111111111111111111111111111111",
	conversation: "1",
	baseline: { runs: [98, 100, 102], secondary: [{ name: "seconds", value: 1.2 }], seconds: 1.2 },
};
