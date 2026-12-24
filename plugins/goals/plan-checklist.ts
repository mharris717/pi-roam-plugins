// The session's plan checklist (`rcarmo.plan`), read and never copied: the plan stays that plugin's. Where Plan is not
// installed or not on, the reference never gets live and there is simply no plan.
import {
	awaitWithContext,
	type Context,
	type Host,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { DEFAULT_PLAN, type PlanStep, SessionPlan } from "./plan-contract.ts";

/** How long the first look waits for the plan to load. */
const LOAD_MS = 2_000;

/** The plan of the session this worker runs, held from the first time a goal needs it. */
export class PlanChecklist {
	#take: (() => Reference<typeof SessionPlan>) | undefined;
	#plan: Reference<typeof SessionPlan> | undefined;

	/** Names whose plan it is, until the answer is called. */
	attach(host: Pick<Host<PiRoamPrincipal>, "hold">, session: SessionId, context: Context): () => void {
		this.#take = () => host.hold(SessionPlan, { session }, context);
		return () => {
			this.#take = undefined;
			this.#plan?.release();
			this.#plan = undefined;
		};
	}

	/** The plan's steps now, none while it is still the starter plan; `undefined` without a plan to read. */
	get steps(): readonly PlanStep[] | undefined {
		if (this.#plan?.state.value.kind !== "live") return undefined;
		const { markdown, plan } = this.#plan.plan.value;
		return markdown === DEFAULT_PLAN ? [] : plan;
	}

	/** Holds the plan; the first time, waits a moment at most while it loads. */
	async loaded(context: Context): Promise<void> {
		if (this.#plan !== undefined || this.#take === undefined) return;
		const plan = this.#take();
		this.#plan = plan;
		if (plan.state.value.kind !== "loading") return;
		const done = Promise.withResolvers<void>();
		const timer = setTimeout(done.resolve, LOAD_MS);
		const watching = withCancel(context);
		try {
			const watch = await plan.state.watch(watching.context);
			watch.start(async (call) => {
				if (call.kind === "failed" || call.value.kind !== "loading") done.resolve();
			});
			if (watch.value.kind === "loading") await awaitWithContext(done.promise, context);
		} finally {
			clearTimeout(timer);
			watching.cancel();
		}
	}
}

export const doneIn = (steps: readonly PlanStep[]) => steps.filter((step) => step.status === "completed").length;

export const openIn = (steps: readonly PlanStep[]) => steps.filter((step) => step.status !== "completed");

/** `step`'s words as they are compared: spaced as they may be, and without what a list of steps puts around them. */
const wordsOf = (step: string) =>
	step
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^- /, "")
		.replace(/ \(in progress\)$/, "");

/** The open ones of `steps`: those `named` as other work, one for each name, and the rest. */
export function splitOpen(
	steps: readonly PlanStep[],
	named: readonly string[],
): { readonly left: readonly PlanStep[]; readonly open: readonly PlanStep[] } {
	const names = named.map(wordsOf);
	const left: PlanStep[] = [];
	const open: PlanStep[] = [];
	for (const step of openIn(steps)) {
		const at = names.indexOf(wordsOf(step.step));
		if (at === -1) open.push(step);
		else {
			names.splice(at, 1);
			left.push(step);
		}
	}
	return { left, open };
}
