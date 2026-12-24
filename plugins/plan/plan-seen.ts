// What the agent goes by when it changes the plan: the revision each conversation's model saw last. A change that counts on more
// than the words it names (a step's number, the whole plan) is made only over that revision, so it never lands on
// another step, or over a step, that someone changed meanwhile.

import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";
import type { Plan, PlanChange } from "./contract.ts";

const byNumber = (place: unknown) => typeof place === "number";

/** Whether `change` is right only for the plan its author saw: it counts steps, or replaces them all. */
export function needsSeen(change: PlanChange): boolean {
	if (change.kind !== "patch") return change.kind !== "edit";
	return change.patches.some((patch) =>
		patch.operation === "add"
			? byNumber(patch.before) || byNumber(patch.after)
			: patch.index !== undefined && patch.match === undefined,
	);
}

export class PlanSeen {
	readonly #revisions = new Map<ConversationId, number>();
	#last: Promise<unknown> = Promise.resolve();

	/** Conversation `id` saw the plan at `revision`; `undefined`: it isn't told the plan, so nothing is known. */
	saw(id: ConversationId, revision: number | undefined): void {
		if (revision === undefined) this.#revisions.delete(id);
		else this.#revisions.set(id, revision);
	}

	/** The revision conversation `id` saw last; 0 when none is known. */
	last(id: ConversationId): number {
		return this.#revisions.get(id) ?? 0;
	}

	/**
	 * Has `make` make conversation `id`'s `change`, over the revision it saw last at most where the change needs that: a
	 * later one it names is a script's, which read the plan without the model seeing it. One at a time, in the order
	 * asked: a script's changes made at once build on each other.
	 */
	change(id: ConversationId, change: PlanChange, make: (change: PlanChange) => Promise<Plan>): Promise<Plan> {
		const made = this.#last.then(async () => {
			const seen = this.#revisions.get(id);
			const over =
				seen === undefined || !needsSeen(change) ? change.revision : Math.min(change.revision ?? seen, seen);
			const plan = await make(over === undefined ? change : { ...change, revision: over });
			// Made by words over a plan someone else changed: what the model saw is still the earlier one.
			if (seen === undefined || plan.revision === seen + 1) this.saw(id, plan.revision);
			return plan;
		});
		this.#last = made.catch(() => {});
		return made;
	}
}
