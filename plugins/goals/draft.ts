// What a person typed into a goal's fields, and the goal or the limits it says, or what is wrong with it. Kept as
// text, so a half-typed number stays as typed.
import type { MessageData } from "@earendil-works/pi-roam/v1";
import { DEFAULT_TURNS, type GoalInput, LIMIT_RANGES, type Limits, OBJECTIVE_MAX } from "./contract.ts";
import { messages } from "./messages.ts";

export type LimitName = keyof Limits;
export const LIMIT_NAMES: readonly LimitName[] = ["turns", "tokens", "minutes"];

export type LimitsDraft = Readonly<Record<LimitName, string>>;
export type GoalDraft = { readonly objective: string; readonly rubric: string; readonly limits: LimitsDraft };

export const NEW_GOAL: GoalDraft = {
	objective: "",
	rubric: "",
	limits: { turns: String(DEFAULT_TURNS), tokens: "", minutes: "" },
};

/** The limits as a person would have typed them. */
export function limitsDraft({ turns, tokens, minutes }: Limits): LimitsDraft {
	return { turns: text(turns), tokens: text(tokens), minutes: text(minutes) };
}

function text(limit: number | null): string {
	return limit === null ? "" : String(limit);
}

/** A field's words: empty is no limit; spaces, commas, dots and underscores may group a number's digits. */
export function readLimit(name: LimitName, typed: string): number | null | undefined {
	const trimmed = typed.trim();
	if (trimmed === "") return null;
	if (!/^\d+$/.test(trimmed) && !/^\d{1,3}(?:[\s,._]\d{3})+$/.test(trimmed)) return undefined;
	const value = Number(trimmed.replace(/\D/g, ""));
	const { min, max } = LIMIT_RANGES[name];
	return value >= min && value <= max ? value : undefined;
}

const LABELS = { turns: "limitTurns", tokens: "limitTokens", minutes: "limitMinutes" } as const;

export function limitLabel(name: LimitName): MessageData {
	return messages.message(LABELS[name]);
}

/** The limits the fields say, or the first field that says none. */
export function readLimits(
	draft: LimitsDraft,
): { readonly limits: Limits; readonly wrong?: undefined } | { readonly wrong: LimitName } {
	const limits: { -readonly [Name in LimitName]: number | null } = { turns: null, tokens: null, minutes: null };
	for (const name of LIMIT_NAMES) {
		const value = readLimit(name, draft[name]);
		if (value === undefined) return { wrong: name };
		limits[name] = value;
	}
	return { limits };
}

/** The goal the fields say, or what is missing: the objective, or a limit's name. */
export function readGoal(
	draft: GoalDraft,
): { readonly input: GoalInput; readonly wrong?: undefined } | { readonly wrong: "objective" | LimitName } {
	const objective = draft.objective.trim();
	if (objective === "" || objective.length > OBJECTIVE_MAX) return { wrong: "objective" };
	const read = readLimits(draft.limits);
	if (read.wrong !== undefined) return read;
	return { input: { objective, rubric: draft.rubric.trim(), ...read.limits } };
}

const NAME_MAX = 60;

/** A goal's name from its objective: its first line, cut at a word. */
export function goalName(objective: string): string {
	const line = objective.trim().split("\n", 1)[0]!.trim();
	if (line.length <= NAME_MAX) return line;
	const cut = line.slice(0, NAME_MAX);
	const word = cut.lastIndexOf(" ");
	return `${(word > NAME_MAX / 2 ? cut.slice(0, word) : cut).trimEnd()}…`;
}
