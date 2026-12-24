// The scheduler's clock on the server: waits for the first task due or run needing something, makes the runs of what
// came due, and works on the runs a few at a time, so a session slow to start holds no other back. Everything it knows is
// in the store: a restart goes on from there, and what came due while the server was down runs once, late.

import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	type EpochMs,
	epochNow,
	type FacetHost,
	type PiRoamPrincipal,
	reportError,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { CheckSchedule } from "@earendil-works/pi-roam/v1/server/providers";
import { SchedulerStore } from "./own.server.ts";
import { schedulerPlugin } from "./plugin.ts";
import { LEASE_MS, STEP_MS, step } from "./runs.ts";

/** How many runs are worked on at once. */
const AT_ONCE = 4;

/** The longest wait, in milliseconds: a computer that slept, or whose clock was set, is noticed within it. */
const WAIT_MS = 30_000;

/** Runs the scheduler's clock on `host` while the server lives. */
export function serveEngine(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, schedulerPlugin.id("engine"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const store = self.get(SchedulerStore, {});
		const clock = new CheckSchedule();
		const tasks = self.liveQuery(store.dueTasks.next, {}, { first: 1 });
		const runs = self.liveQuery(store.dueRuns.waking, {}, { first: 1 });
		const first = self.derive([tasks, runs], ([due, waking]) =>
			Math.min(due.rows[0] ?? Number.MAX_SAFE_INTEGER, waking.rows[0] ?? Number.MAX_SAFE_INTEGER),
		);
		let working = 0;
		/** Waits for what is first now; for a run to end while none can start. */
		const wait = () => {
			const soonest = Date.now() + WAIT_MS;
			clock.dueAt(working < AT_ONCE ? Math.min(first.value, soonest) : soonest);
		};
		self.on(first, async () => wait());
		self.onLive(async (ctx) => {
			await clock.run((check) => pass(check), ctx);
		});

		/** Makes the runs of what is due, then starts on as many as there is room for. */
		async function pass(ctx: Context): Promise<void> {
			try {
				await runtime.value.host.root(async (root) => {
					let more = true;
					while (more) more = await store.claim({ now: epochNow() }, root);
					if (working >= AT_ONCE) return;
					const now = epochNow();
					const until = (now + LEASE_MS) as EpochMs;
					const leases = await store.lease({ now, until, max: AT_ONCE - working }, root);
					for (const lease of leases) {
						working += 1;
						void runtime.value.host
							.root(
								(own) => step(store, lease, own),
								// Cut before its lease lapses, and when the engine ends.
								withAbortSignal(AbortSignal.any([AbortSignal.timeout(STEP_MS), ...signalOf(ctx)]), ctx),
							)
							.catch((error) => {
								if (ctx.abortSignal?.aborted !== true)
									reportError("scheduler: a run could not go on", error, BACKGROUND_CONTEXT);
							})
							.finally(() => {
								working -= 1;
								wait();
							});
					}
				}, ctx);
			} catch (error) {
				ctx.abortSignal?.throwIfAborted();
				reportError("scheduler: what is due could not be read", error, ctx);
				// The store said no: again in a while rather than at once.
				clock.dueIn(5_000);
				return;
			}
			wait();
		}
	});
}

/** `ctx`'s signal, if it has one. */
function signalOf(ctx: Context): readonly AbortSignal[] {
	return ctx.abortSignal === undefined ? [] : [ctx.abortSignal];
}
