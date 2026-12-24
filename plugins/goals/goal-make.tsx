// A goal's fields in Pi Roam's own make step (New, in a session).
import { type MakeProps, useMakeState, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { GoalInput } from "./contract.ts";
import { type GoalDraft, goalName, limitsDraft, NEW_GOAL, readGoal } from "./draft.ts";
import { GoalFields, useLimitError } from "./goal-fields.tsx";
import styles from "./goals.module.css";
import { messages } from "./messages.ts";

/** The first draft: what a request suggests, else a new goal's. */
function startingFrom(prefill: Partial<GoalInput> | undefined): GoalDraft {
	if (prefill === undefined) return NEW_GOAL;
	const { objective = "", rubric = "", turns, tokens = null, minutes = null } = prefill;
	const limits = limitsDraft({ turns: turns ?? null, tokens, minutes });
	return {
		objective,
		rubric,
		limits: turns === undefined ? { ...limits, turns: NEW_GOAL.limits.turns } : limits,
	};
}

export function GoalMake({ prefill, blocked, onState }: MakeProps<GoalInput>) {
	const { t } = useMessages(messages);
	const errorOf = useLimitError();
	const [draft, setDraft] = useState(() => startingFrom(prefill));
	useMakeState<GoalInput>(onState, () => {
		const read = readGoal(draft);
		if (read.wrong === undefined) return { kind: "ready", input: read.input, name: goalName(draft.objective) };
		return { kind: "missing", line: read.wrong === "objective" ? t("needObjective") : errorOf(read.wrong) };
	}, [draft, errorOf, t]);
	return (
		<div className={styles.form}>
			<GoalFields disabled={blocked} draft={draft} onDraft={setDraft} />
		</div>
	);
}
