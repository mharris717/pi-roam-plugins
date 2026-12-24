// Worker facet for `rcarmo.notify`: the agents' `send` tool, and the session's open requests reported to the server.
// A worker gets nothing secret: it names a channel, the server sends.

import { setTimeout as delay } from "node:timers/promises";
import {
	agentTool,
	type Context,
	contribute,
	defineFacet,
	obj,
	Question,
	type Reference,
	reportError,
	SessionRequests,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { type CommitChange, chord, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	type OpenHarness,
	SessionHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { PushId, PushKind, SEND_FIELDS, SendReceipt } from "./contract.ts";
import { MAX_OPEN_REQUESTS, RequestFeed } from "./own.ts";
import { notifyPlugin } from "./plugin.ts";

/** How long commits are gathered before the requests are read again. */
const GATHER_MS = 300;
const RETRY_MS = 3_000;

const send = defineTool({
	name: "send",
	description:
		"Sends a short notification to the phone, browser or webhook of a notification channel (`thing` from " +
		`${agentTool(Workspace.name, "things")}). Use it for something a person asked to be told of or must know now, not ` +
		"for progress: they are told anyway when your run ends, fails or waits for an answer. `priority` is `low`, " +
		"`normal` (default) or `high`, which may sound in quiet hours. Never put secrets in it: it leaves this Pi. Answers " +
		"`{ outcome }`: `sent`; `held` with `why` (the channel's settings keep it back: don't try again; one held for quiet hours may " +
		"come in a summary after them); `refused`, " +
		"`unreachable`, `not-set-up` or `blocked` when it didn't arrive.",
	parameters: obj({ thing: PushId, ...SEND_FIELDS }),
	structuredOutputSchema: SendReceipt,
	subject: ({ title }, outcome) => {
		const { outcome: became } = (outcome?.structuredOutput ?? {}) as { outcome?: string };
		return { title: title ?? null, held: became === "held" };
	},
	execute: async ({ thing, ...note }, _api, context) =>
		answered(await chord(async (ctx) => (await getThingWith(PushKind, thing, "use", ctx)).send(note, ctx), context)),
});

export default defineFacet((host, self) => {
	thingTools(self, PushKind, {
		description: "Notification channels: tell a person something on their phone, browser or webhook.",
		tools: () => [send],
	});

	contribute(host, notifyPlugin.id("requests"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harness = self.registry(SessionHarness);
		self.onLive(async (ctx) => {
			const { host: worker, session } = runtime.value;
			const feed = worker.hold(RequestFeed, {}, ctx);
			const requests = worker.hold(SessionRequests, { session }, ctx);
			try {
				await report(feed, requests, harness, ctx);
			} finally {
				requests.release();
				feed.release();
			}
		});
	});
});

/** Reports the session's open requests at its start and after each commit that changed them. */
async function report(
	feed: Reference<typeof RequestFeed>,
	requests: Reference<typeof SessionRequests>,
	harness: {
		readonly value: OpenHarness | undefined;
		watch(context: Context): Promise<{ start(call: () => Promise<void>): void; stop(): Promise<unknown> }>;
	},
	context: Context,
): Promise<void> {
	const signal = context.abortSignal;
	const over = () => signal?.aborted === true;
	let wake = Promise.withResolvers<void>();
	let observation: { detach(): void } | undefined;
	let attached: OpenHarness | undefined;
	/** The open requests the server was told of; `undefined`: it may hold another worker's, so even none is news. */
	let told: string | undefined;
	/** When someone last wrote to the agent, as far as this worker saw. */
	let saidAt = 0;
	/** When each message still queued was written: the agent may ask something before it takes them in. */
	const queued = new Map<string, number>();
	const attach = () => {
		const open = harness.value;
		if (open === attached) return;
		observation?.detach();
		observation = undefined;
		attached = open;
		if (open === undefined || open.closing) return;
		observation = open.durable.observeCommits({
			advance: ({ changes }) => {
				saidAt = Math.max(saidAt, ...saidTimes(changes, queued));
				// A request comes with its card; how one ended is no entry, so while any is open every commit may tell.
				if (told !== "" || changes.some(isRequestCard)) wake.resolve();
			},
			end: () => {},
		});
		wake.resolve();
	};
	const stop = () => {
		wake.resolve();
	};
	signal?.addEventListener("abort", stop, { once: true });
	const watches = [
		{ watch: await harness.watch(context), call: attach },
		// A server that comes back (a plugin applied, a restart) has forgotten what it was told.
		{
			watch: await feed.state.watch(context),
			call: () => {
				told = undefined;
				wake.resolve();
			},
		},
	];
	try {
		for (const { watch, call } of watches) watch.start(async () => call());
		attach();
		while (!over()) {
			await wake.promise;
			if (over()) return;
			wake = Promise.withResolvers<void>();
			await delay(GATHER_MS, undefined, { signal }).catch(() => undefined);
			if (over()) return;
			if (feed.state.value.kind !== "live") continue;
			try {
				const { rows } = await requests.page({ closed: false, limit: MAX_OPEN_REQUESTS }, context);
				const open = rows.map(({ request, raisedAt, type }) => ({
					request,
					raisedAt,
					passed: type === Question.name && saidAt > raisedAt,
				}));
				const now = open.map(({ request, passed }) => `${request}${passed ? "+" : ""}`).join(" ");
				if (now === told) continue;
				await feed.report({ open }, context);
				told = now;
			} catch (error) {
				if (over()) return;
				reportError("notify: reporting the session's open requests", error, context);
				await delay(RETRY_MS, undefined, { signal }).catch(() => undefined);
				wake.resolve();
			}
		}
	} finally {
		observation?.detach();
		signal?.removeEventListener("abort", stop);
		await Promise.all(watches.map(({ watch }) => watch.stop()));
	}
}

/** Whether `change` adds a request's card, or what became of one, to a conversation. */
function isRequestCard(change: CommitChange): boolean {
	return change.type === "entry" && change.value.kind.startsWith("pi.things.request");
}

/** The entry kinds of what people write in other services, which come as a plugin's input. */
const RELAYED: ReadonlySet<string> = new Set(["rcarmo.telegram.message"]);

/**
 * When each message a person wrote that `changes` add to a conversation was written, here or in another service. What
 * plugins write themselves (a scheduled prompt, a goal's next turn) answers no question. Keeps `queued` up to date.
 */
export function saidTimes(changes: readonly CommitChange[], queued: Map<string, number>, now = Date.now()): number[] {
	const written = new Map<unknown, number>();
	for (const change of changes) {
		if (change.type !== "submission" || change.value.type !== "input") continue;
		const { id, status, entry } = change.value;
		const at = queued.get(String(id)) ?? now;
		if (status === "queued") queued.set(String(id), at);
		else queued.delete(String(id));
		if (entry !== undefined) written.set(entry, at);
	}
	return changes.flatMap((change) => {
		if (change.type !== "entry") return [];
		const { id, kind } = change.value;
		const said = inputAuthor(change.value)?.kind === "person" || RELAYED.has(kind);
		return said ? [written.get(id) ?? now] : [];
	});
}
