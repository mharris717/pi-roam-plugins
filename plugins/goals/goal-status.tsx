// How a goal stands, in a few words: its status chip, why it stopped, and the clock its time runs by.
import { Chip, type ChipSemantic } from "@earendil-works/elanor-react";
import type { MessageData } from "@earendil-works/pi-roam/v1";
import { useMessageText } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { type GoalStatus, type GoalView, MAX_STRIKES } from "./contract.ts";
import { messages } from "./messages.ts";

const SEMANTIC: Readonly<Record<GoalStatus, ChipSemantic>> = {
	active: "positive",
	paused: "neutral",
	blocked: "negative",
	budget_limited: "warning",
	complete: "positive",
	stopped: "neutral",
};

export function statusText(status: GoalStatus): MessageData {
	return messages.message(`status_${status}`);
}

export function StatusChip({ status }: { readonly status: GoalStatus }) {
	const text = useMessageText();
	return (
		<Chip.Root data-goal-status={status} density="compact" semantic={SEMANTIC[status]} variant="soft">
			<Chip.Label>{text(statusText(status))}</Chip.Label>
		</Chip.Root>
	);
}

/** Why a goal waits for a person; `undefined`: it doesn't. */
export function reasonText({ status, reason }: Pick<GoalView, "status" | "reason">): MessageData | undefined {
	if (status !== "paused" && status !== "blocked" && status !== "budget_limited") return undefined;
	switch (reason) {
		case "person":
			return messages.message("reason_person_paused");
		case "interrupted":
			return messages.message("reason_interrupted");
		case "raised":
			return messages.message("reason_raised");
		case "agent":
			return messages.message("reason_agent");
		case "no_progress":
			return messages.message("reason_no_progress", MAX_STRIKES);
		case "tokens":
			return messages.message("reason_tokens");
		case "turns":
			return messages.message("reason_turns");
		case "minutes":
			return messages.message("reason_minutes");
		case "none":
		case "resumed":
		case "evidence":
			return undefined;
	}
}

const SECOND = 1_000;

/** The time now, moving once a second while `running`. */
export function useNow(running: boolean): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		setNow(Date.now());
		if (!running) return;
		const timer = setInterval(() => setNow(Date.now()), SECOND);
		return () => clearInterval(timer);
	}, [running]);
	return now;
}

/** `ms` as a clock shows it: 4:05, 1:04:05. */
export function clockText(ms: number): string {
	const seconds = Math.floor(ms / SECOND);
	const two = (value: number) => String(value).padStart(2, "0");
	const hours = Math.floor(seconds / 3_600);
	const minutes = Math.floor(seconds / 60) % 60;
	return hours === 0 ? `${minutes}:${two(seconds % 60)}` : `${hours}:${two(minutes)}:${two(seconds % 60)}`;
}
