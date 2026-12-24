// What an agent hears after a trial that a log alone wouldn't tell it: a gain worth a second try, an idea it
// tried before, or a loop that is stuck.

import type { Experiment, Trial } from "./contract.ts";
import { likelyKept, WITHIN_NOISE } from "./judge.ts";

/** Trials in a row without a kept one before the agent is told to change its approach, then to consider stopping. */
export const PLATEAU = 5;
export const DEAD_END = 10;

/** Said wherever a loop ends: the branch is an offer to the person, and models merge it unasked otherwise. */
export const LEAVE_MERGE =
	"Never merge the branch or otherwise bring it into the person's own, not even as a fast-forward, unless they asked " +
	"you to merge it: name it in your answer and leave that to them.";

/** `LEAVE_MERGE`; for a subagent also what to pass on, as the agent it works for may never have read these tools. */
export function leaveMerge({ branch }: Pick<Experiment, "branch">, subagent: boolean): string {
	if (!subagent) return LEAVE_MERGE;
	return (
		`${LEAVE_MERGE} The agent you work for hasn't read this, so end your answer to it with: "Nothing was merged. ` +
		`Merging \`${branch}\` is the person's decision: don't merge it unless they asked you to."`
	);
}

const words = (text: string) =>
	text
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean)
		.join(" ");

const unclear = ({ outcome, detail }: Trial) => outcome === "reverted" && detail.startsWith(WITHIN_NOISE);

/** What it would take to see a gain that the noise hides. */
function tooSmall(experiment: Experiment, bar: number): string {
	const kept = likelyKept(experiment, bar);
	const { samples } = experiment;
	const here =
		kept === undefined
			? ""
			: `Here, ${samples === 1 ? "one run" : `${samples} runs`} per measurement mostly show only gains above about ${kept}%. `;
	return `${here}A smaller one needs a new experiment with more \`samples\`: suggest that to the person in your summary.`;
}

/**
 * Advice after the last of `trials`, whose gain had to pass `bar` percent, for the agent or `subagent` that recorded it;
 * empty when there is none.
 */
export function adviceFor(
	experiment: Experiment,
	trials: readonly Trial[],
	{ bar = 0, subagent = false } = {},
): string {
	const { trials: count, bestTrial, maxTrials } = experiment;
	if (count >= maxTrials) return `All trials are used: \`stop\` with a summary. ${leaveMerge(experiment, subagent)}`;
	const last = trials.at(-1);
	if (last === undefined || last.trial === 0 || last.outcome === "kept") return "";
	const advice: string[] = [];
	const earlier = trials.find(
		({ trial, outcome, hypothesis }) =>
			trial > 0 && trial < last.trial && outcome !== "kept" && words(hypothesis) === words(last.hypothesis),
	);
	if (earlier === undefined && unclear(last)) {
		// Once only: each more try is another chance for a change that does nothing to look like a gain.
		return "This may still be a real gain. Make the same change again and record it once more with the same hypothesis.";
	}
	if (earlier !== undefined) {
		advice.push(
			unclear(earlier)
				? `Trial ${earlier.trial} tried this already, and its gain was within the noise. Go on with another idea. ${tooSmall(experiment, bar)}`
				: `Trial ${earlier.trial} tried this already: ${earlier.outcome}.`,
		);
	}
	const without = count - bestTrial;
	if (without >= DEAD_END) {
		advice.push(`${without} trials without an improvement. Stop with a summary unless a new kind of idea is left.`);
	} else if (without >= PLATEAU) {
		advice.push(
			`${without} trials without an improvement. Stop tuning: read the log and the code again, and change the approach.`,
		);
	}
	return advice.join(" ");
}
