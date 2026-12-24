// A goal's fields, wherever a goal is made or its limits changed: the pane's form, the make sheet and Change limits.
import { Field, Input, TextArea } from "@earendil-works/elanor-react";
import { useMessages, useMessageText } from "@earendil-works/pi-roam/v1/web";
import { useCallback } from "react";
import { LIMIT_RANGES, OBJECTIVE_MAX } from "./contract.ts";
import { type GoalDraft, LIMIT_NAMES, type LimitName, type LimitsDraft, limitLabel, readLimit } from "./draft.ts";
import styles from "./goals.module.css";
import { messages } from "./messages.ts";

/** Why a limit's field can't be taken, in the reader's words and numbers. */
export function useLimitError(): (name: LimitName) => string {
	const { t, locale } = useMessages(messages);
	const text = useMessageText();
	return useCallback(
		(name) => {
			const number = new Intl.NumberFormat(locale);
			const { min, max } = LIMIT_RANGES[name];
			return t("badLimit", text(limitLabel(name)), number.format(min), number.format(max));
		},
		[t, text, locale],
	);
}

export function GoalFields({
	draft,
	disabled,
	onDraft,
}: {
	readonly draft: GoalDraft;
	readonly disabled: boolean;
	readonly onDraft: (draft: GoalDraft) => void;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<Field.Root disabled={disabled}>
				<Field.Label>{t("objective")}</Field.Label>
				<TextArea
					data-goal-objective=""
					maxLength={OBJECTIVE_MAX}
					onValueChange={(objective) => onDraft({ ...draft, objective })}
					placeholder={t("objectivePlaceholder")}
					rows={3}
					value={draft.objective}
				/>
			</Field.Root>
			<Field.Root disabled={disabled}>
				<Field.Label>{t("rubric")}</Field.Label>
				<TextArea
					data-goal-rubric=""
					maxLength={OBJECTIVE_MAX}
					onValueChange={(rubric) => onDraft({ ...draft, rubric })}
					placeholder={t("rubricPlaceholder")}
					rows={2}
					value={draft.rubric}
				/>
			</Field.Root>
			<LimitFields disabled={disabled} draft={draft.limits} onDraft={(limits) => onDraft({ ...draft, limits })} />
		</>
	);
}

export function LimitFields({
	draft,
	disabled,
	onDraft,
}: {
	readonly draft: LimitsDraft;
	readonly disabled: boolean;
	readonly onDraft: (draft: LimitsDraft) => void;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const errorOf = useLimitError();
	const wrong = LIMIT_NAMES.filter((name) => readLimit(name, draft[name]) === undefined);
	return (
		<fieldset className={styles.limits}>
			<legend className={styles.legend}>{t("limits")}</legend>
			<div className={styles.limitGrid}>
				{LIMIT_NAMES.map((name) => (
					<Field.Root disabled={disabled} invalid={wrong.includes(name)} key={name}>
						<Field.Label>{text(limitLabel(name))}</Field.Label>
						<Input
							autoComplete="off"
							data-goal-limit={name}
							inputMode="numeric"
							onValueChange={(typed) => onDraft({ ...draft, [name]: typed })}
							placeholder={t("noLimit")}
							value={draft[name]}
						/>
					</Field.Root>
				))}
			</div>
			{wrong.length === 0 ? (
				<p className={styles.hint}>{t("limitsNote")}</p>
			) : (
				<p className={styles.wrong} data-goal-wrong="" role="alert">
					{errorOf(wrong[0]!)}
				</p>
			)}
		</fieldset>
	);
}
