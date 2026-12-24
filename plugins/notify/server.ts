// Server facet for `rcarmo.notify`: serves the channel kind, follows every session for the moments worth telling
// (`tracker.ts`), takes open requests from the sessions' workers, and serves the devices' service worker.
//
// A channel speaks only of sessions its people can open: for each moment, each person of a channel is asked for what
// they are given of the channel inside that session, which is nothing where they have no role, where the session isn't
// at or below the channel's place, where the channel is hidden, and while device policy blocks it.

import {
	allow,
	attention,
	type Context,
	callerKeyOf,
	constant,
	contribute,
	defineFacet,
	deny,
	epochNow,
	type FacetHost,
	forbidden,
	type Host,
	invalid,
	obj,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	SelectionList,
	type SelectionRow,
	type SessionId,
	sessionOf,
	sleep,
	str,
	untilAborted,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	Http,
	ServerRuntime,
	serveSelections,
	Things,
	thingServer,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type Priority, type PushId, PushKind, Service } from "./contract.ts";
import { messages } from "./messages.ts";
import { RequestFeed, Viewing, WORKER_PATH } from "./own.ts";
import { notifyPlugin } from "./plugin.ts";
import { durationText, EVENT_PRIORITY, heldBack, isQuiet, Reminders, tooShort } from "./routing.ts";
import {
	Channels,
	isReady,
	type Missed,
	runsOfChannel,
	type StoredChannel,
	serveChannels,
	topicAddress,
	webhookAddress,
} from "./store.ts";
import { SERVICE_WORKER } from "./sw.ts";
import { type Moment, type SessionFacts, SessionTracker } from "./tracker.ts";

/** Every session, the last touched first: whatever just happened is on the first page. */
const RecentSessions = notifyPlugin.selection("recent-sessions", {
	kinds: [SessionWorkspace],
	depth: "everything",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

/** Every thing that says it needs someone, of any plugin: a goal that is blocked or used up a limit. */
const WaitingThings = notifyPlugin.selection("waiting-things", {
	kinds: "all",
	depth: "everything",
	where: attention("needs-you"),
	sort: [{ by: "touchedAt", dir: "desc" }],
});

/** A make's input once checked: what device policy judges and `making` stores. */
const Prepared = obj({ service: Service, url: str() });

/** An agent's nudges a channel takes in `NUDGE_WINDOW_MS`: a loop can't use up a Pushover quota or a person's patience. */
const MAX_NUDGES = 20;
const NUDGE_WINDOW_MS = 10 * 60 * 1000;

const FOLLOW_RETRY_MS = 5_000;
const ATTEMPTS = 4;
/** How often reminders and the end of quiet hours are looked for. */
const TICK_MS = 10_000;
/** The most notices a summary names, and the most characters of an agent's own. */
const SUMMARY_LINES = 8;
const SUMMARY_NUDGE = 160;

/** `messages` in English: a notification is for whoever has the device, not for a page with a language. */
const words = messages.in(undefined);
const NOTE_KEYS = {
	completed: "noteCompleted",
	failed: "noteFailed",
	"needs-you": "noteNeedsYou",
} as const;

/** Who is looking at which session now, by how many pages. */
class Viewers {
	readonly #pages = new Map<SessionId, Map<PersonId, number>>();

	add(session: SessionId, person: PersonId): () => void {
		const people = this.#pages.get(session) ?? new Map<PersonId, number>();
		this.#pages.set(session, people);
		people.set(person, (people.get(person) ?? 0) + 1);
		return () => {
			const left = (people.get(person) ?? 1) - 1;
			if (left > 0) people.set(person, left);
			else people.delete(person);
			if (people.size === 0 && this.#pages.get(session) === people) this.#pages.delete(session);
		};
	}

	has(session: SessionId, person: PersonId): boolean {
		return this.#pages.get(session)?.has(person) === true;
	}
}

export default defineFacet((host) => {
	const viewers = new Viewers();
	let tracker: SessionTracker | undefined;
	const nudges = new Map<string, number[]>();

	serveChannels(host, (url, init) => fetch(url, init));
	serveSelections(host, [RecentSessions, WaitingThings]);
	serveWorker(host);

	thingServer(host, PushKind, {
		policy: {
			restrict: {
				runs: {
					prepared: Prepared,
					prepare: async ({ service, url }) => {
						if (service !== "webhook" && service !== "ntfy") return { service, url: "" };
						const topic = service === "ntfy";
						const address = (topic ? topicAddress : webhookAddress)(url ?? "");
						if (address === undefined)
							throw invalid("args", `notify: not a ${topic ? "topic" : "webhook"} address`, {
								message: messages.message(topic ? "badTopic" : "badUrl"),
							});
						return { service, url: address };
					},
					runsOf: ({ service, url }) => runsOfChannel(service, url),
					recover: async (channel, ctx) => {
						await (await ctx.get(Channels, {})).recover({ channel }, ctx);
					},
				},
			},
		},
		implement: ({ thing, caller, self }) => {
			const store = self.get(Channels, {});
			// Pinned for this object: loaded before it goes live, kept while it lives.
			const stored = store.channels.at(thing);
			return {
				service: () => self.derive([stored], ([{ service }]) => service),
				destination: () =>
					self.derive([stored], ([{ service, url }]) => {
						if (service === "webhook" || service === "ntfy") return url === "" ? "" : new URL(url).host;
						return words.render(messages.message(service === "pushover" ? "servicePushover" : "serviceWebpush"));
					}),
				ready: () => self.derive([stored], ([value]) => isReady(value)),
				keySaved: () => self.derive([stored], ([{ service, keys }]) => service !== "webpush" && keys !== ""),
				settings: () => self.derive([stored], ([{ settings }]) => settings),
				last: () => self.derive([stored], ([{ last }]) => last),
				address: () => self.derive([stored], ([{ url }]) => url),
				devices: () =>
					self.derive([stored], ([{ devices }]) =>
						devices.map(({ id, label, person, addedAt }) => ({ id, label, person, addedAt })),
					),
				vapidKey: () => self.derive([stored], ([{ vapidKey }]) => vapidKey),
				send: async ({ title, message, priority = EVENT_PRIORITY.nudge }, ctx) => {
					const data = stored.value;
					const session = caller.kind === "agent" ? caller.session : undefined;
					const why = heldBack(data.settings, "nudge", priority, epochNow());
					if (why !== undefined && !(why === "quiet-hours" && data.settings.quiet.summary))
						return { outcome: "held", why };
					const people = peopleOf(data).filter(
						(person) => !(data.settings.skipViewing && session !== undefined && viewers.has(session, person)),
					);
					if (people.length === 0 && peopleOf(data).length > 0) return { outcome: "held", why: "viewing" };
					admitNudge(nudges, thing, epochNow());
					if (why !== undefined) {
						const missed = { event: "nudge", title: `${title}: ${message}`, people } as const;
						await store.miss(
							{ channel: thing, missed: { ...missed, ...(session === undefined ? {} : { session }) } },
							ctx,
						);
						return { outcome: "held", why };
					}
					const { outcome, status } = await store.deliver(
						{
							channel: thing,
							event: "nudge",
							title,
							message,
							priority,
							...(session === undefined ? {} : { session }),
							people,
							attempts: 2,
						},
						ctx,
					);
					return { outcome, ...(status === undefined ? {} : { status }) };
				},
				configure: (change, ctx) => store.configure({ channel: thing, change }, ctx),
				setKeys: ({ token, user }, ctx) =>
					store.setKeys({ channel: thing, token, ...(user === undefined ? {} : { user }) }, ctx),
				test: (_args, ctx) =>
					store.deliver(
						{
							channel: thing,
							event: "test",
							title: words.render(messages.message("noteTestTitle")),
							message: words.render(messages.message("noteTest")),
							priority: EVENT_PRIORITY.test,
							attempts: 1,
						},
						ctx,
					),
				addDevice: ({ label, subscription }, ctx) => {
					if (caller.kind !== "person") throw forbidden("notify: only a person has a device");
					return store.addDevice({ channel: thing, person: caller.person, label, subscription }, ctx);
				},
				removeDevice: ({ id }, ctx) => store.removeDevices({ channel: thing, ids: [id] }, ctx),
			};
		},
		making: async ({ thing, prepared, by }, ctx) => {
			// Whose access decides what it speaks of: only a person has any to give.
			if (by.kind !== "person")
				throw forbidden("notify: only a person makes a channel", { message: messages.message("peopleOnly") });
			// The kind says what its things run: every make of it is prepared.
			const { service, url } = prepared!;
			await (await ctx.get(Channels, {})).make({ channel: thing, service, url, person: by.person }, ctx);
		},
		deleted: async (thing, ctx) => {
			nudges.delete(thing);
			await (await ctx.get(Channels, {})).clear({ channel: thing }, ctx);
		},
	});

	host.serve(
		Viewing,
		({ session }, _principal, { person }, self) => {
			self.onLive(async (ctx) => {
				const leave = viewers.add(session, person);
				try {
					await untilAborted(ctx);
				} finally {
					leave();
				}
			});
			return { seen: constant(true) };
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : deny("notify: people only")),
		},
	);

	host.serve(
		RequestFeed,
		(_params, _principal, { session }) => ({
			ready: constant(true),
			report: async ({ open }) => {
				tracker?.requests(session, open);
				return null;
			},
		}),
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("notify: session workers only"),
				),
		},
	);

	contribute(host, notifyPlugin.id("follower"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			const reminders = new Reminders();
			const over = () => ctx.abortSignal?.aborted === true;
			// Each on its own: a service that doesn't answer is tried for a while, and holds nothing else up.
			const start = (fn: (root: Root) => Promise<void>) => {
				void runtime.value.host.root(fn, ctx).catch((error: unknown) => {
					if (!over()) reportError("notify: telling of a session", error, ctx);
				});
			};
			const following = new SessionTracker(epochNow(), (moment) => {
				if (moment.event === "needs-you") reminders.start(moment.session, epochNow());
				start((root) => tell(moment, viewers, root));
			});
			tracker = following;
			const ticking = every(TICK_MS, ctx, () => {
				for (const session of reminders.open((id) => following.waiting(id))) {
					const thing = following.thingOf(session);
					const moment = {
						event: "needs-you",
						session,
						name: following.nameOf(session),
						...(thing === undefined ? {} : { thing }),
					} as const;
					start((root) => tell(moment, viewers, root, reminders));
				}
				start(sendSummaries);
			});
			try {
				while (!over()) {
					try {
						await follow(runtime.value.host, following, ctx);
					} catch (error) {
						if (over()) return;
						reportError("notify: following the sessions", error, ctx);
						await sleep(FOLLOW_RETRY_MS, ctx);
					}
				}
			} finally {
				if (tracker === following) tracker = undefined;
				following.close();
				await ticking;
			}
		});
	});
});

/** Runs `fn` every `ms` until `ctx` ends; its trouble is reported and the next time comes all the same. */
async function every(ms: number, ctx: Context, fn: () => void): Promise<void> {
	const over = () => ctx.abortSignal?.aborted === true;
	while (!over()) {
		try {
			await sleep(ms, ctx);
			if (!over()) fn();
		} catch (error) {
			if (over()) return;
			reportError("notify: reminders and summaries", error, ctx);
		}
	}
}

type Store = Awaited<ReturnType<typeof storeOf>>;
const storeOf = (root: Root) => root.get(Channels, {});

type Root = Parameters<Parameters<Host<PiRoamPrincipal>["root"]>[0]>[0];

/** Hands `tracker` the sessions, now and at each change, until `context` ends. */
async function follow(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	tracker: SessionTracker,
	context: Parameters<Host<PiRoamPrincipal>["root"]>[1],
): Promise<void> {
	await host.root(async (root) => {
		const listOf = (selection: typeof RecentSessions | typeof WaitingThings) =>
			root.get(SelectionList, {
				screen: notifyPlugin.id("follower"),
				selection: selection.name,
				workspace: PI_WORKSPACE,
			});
		const sessions = await listOf(RecentSessions);
		const things = await listOf(WaitingThings);
		const observe = () => tracker.observe(sessions.list.value.rows.map(factsOf));
		const wait = () =>
			tracker.things(
				things.list.value.rows
					// A session that waits is told of by its own facts.
					.filter(({ kind }) => kind !== SessionWorkspace.name)
					.map(({ row, name, parent, touchedAt }) => ({ session: parent, thing: row, name, touchedAt })),
			);
		const watches = [await sessions.list.watch(root), await things.list.watch(root)] as const;
		try {
			watches[0].start(async () => observe());
			watches[1].start(async () => wait());
			observe();
			wait();
			await untilAborted(root);
		} finally {
			await Promise.all(watches.map((watch) => watch.stop()));
			sessions.release();
			things.release();
		}
	}, context);
}

function factsOf(row: SelectionRow): SessionFacts {
	// The selection lists sessions only: their summary is `SessionSummary`, `null` before the worker's first report.
	const summary = row.summary as SessionSummary | null;
	return {
		session: sessionOf(row.row as WorkspaceId),
		name: row.name,
		attention: row.attention,
		touchedAt: row.touchedAt,
		run: summary?.run,
		answeredAt: summary?.answeredAt ?? 0,
	};
}

/** The people channel `data` reaches: each device's, or who made it. */
function peopleOf(data: {
	readonly service: string;
	readonly person: PersonId;
	readonly devices: readonly { readonly person: PersonId }[];
}): PersonId[] {
	return data.service === "webpush" ? [...new Set(data.devices.map(({ person }) => person))] : [data.person];
}

/** Whether `person` may read `channel`'s notices about `session`: the channel covers it and they can open it. */
async function hears(channel: PushId, session: SessionId, person: PersonId, root: Root): Promise<boolean> {
	const things = await root.get(Things, {});
	const callerKey = callerKeyOf({ kind: "person", person });
	const answer = await things.answerOf({ workspace: session, thing: channel, callerKey }, root);
	return answer?.ticks.includes("read") === true;
}

/** Whether `person` may read `missed` now: an agent's own notice is theirs by its channel, as when it is sent at once. */
async function mayStillHear(channel: PushId, missed: Missed, person: PersonId, root: Root): Promise<boolean> {
	return missed.event === "nudge" || missed.session === undefined || hears(channel, missed.session, person, root);
}

/** Runs `fn` for every channel at once: one's trouble (removed meanwhile, its vault locked) is not the others'. */
async function eachChannel(
	root: Root,
	fn: (channel: PushId, data: StoredChannel, store: Store) => Promise<void>,
): Promise<void> {
	const store = await storeOf(root);
	await Promise.all(
		(await store.ids({}, root)).map(async (channel) => {
			try {
				const data = await store.channels.get(channel, root);
				if (data !== undefined) await fn(channel, data, store);
			} catch (error) {
				if (root.abortSignal?.aborted === true) return;
				reportError(`notify: ${channel} couldn't deliver`, error, root);
			}
		}),
	);
}

/**
 * Sends `moment` through every channel that covers its session and whose settings let it pass. With `reminders`, it is
 * a reminder of a wait told before, for the channels that are due one.
 */
async function tell(moment: Moment, viewers: Viewers, root: Root, reminders?: Reminders): Promise<void> {
	// The tracker's sessions come from `sessionOf` and a worker's own principal.
	const session = moment.session as SessionId;
	const { event, tookMs, thing } = moment;
	// A thing's place may be no session: a project's things have nothing to open that waits.
	if (thing !== undefined && !(await isSession(session, root))) return;
	const priority: Priority = EVENT_PRIORITY[event];
	const title = moment.name ?? words.render(messages.message("noteSession"));
	const message = words.render(reminders === undefined ? noteText(moment) : reminderText(moment));
	await eachChannel(root, async (channel, data, store) => {
		const { settings } = data;
		if (!isReady(data)) return;
		if (event === "completed" && tooShort(settings, tookMs)) return;
		const why = heldBack(settings, event, priority, epochNow());
		const missed = why === "quiet-hours" && settings.quiet.summary && reminders === undefined;
		// Quiet hours use no reminder up: the next one comes its time after they end.
		if (why === "quiet-hours") reminders?.postpone(session, channel, epochNow());
		if (why !== undefined && !missed) return;
		if (reminders !== undefined && !reminders.take(session, channel, settings.remindMinutes, epochNow())) return;
		const people: PersonId[] = [];
		for (const person of peopleOf(data)) {
			if (settings.skipViewing && viewers.has(session, person)) continue;
			if (await hears(channel, session, person, root)) people.push(person);
		}
		if (people.length === 0) return;
		if (missed) await store.miss({ channel, missed: { event, session, title, people } }, root);
		else await store.deliver({ channel, event, title, message, priority, session, people, attempts: ATTEMPTS }, root);
	});
}

async function isSession(session: SessionId, root: Root): Promise<boolean> {
	const { kind } = await root.get(WorkspaceKindOf, { workspace: session as SessionId & WorkspaceId });
	return kind.value === SessionWorkspace.name;
}

function reminderText({ thing }: Moment) {
	return thing === undefined ? messages.message("noteStillWaiting") : messages.message("noteThingStillWaiting", thing);
}

function noteText({ event, tookMs, thing }: Moment) {
	if (thing !== undefined) return messages.message("noteThingNeedsYou", thing);
	return event === "completed" && tookMs !== undefined && tookMs >= 1000
		? messages.message("noteCompletedIn", durationText(tookMs))
		: messages.message(NOTE_KEYS[event]);
}

/** Sends each channel whose quiet hours are over what they held back: to each of its people, only what they may hear. */
async function sendSummaries(root: Root): Promise<void> {
	await eachChannel(root, async (channel, data, store) => {
		if (data.missed.length === 0 || isQuiet(data.settings.quiet, epochNow())) return;
		const missed = await store.takeMissed({ channel }, root);
		if (!data.settings.quiet.summary || !isReady(data)) return;
		for (const person of peopleOf(data)) {
			const theirs: Missed[] = [];
			for (const one of missed)
				if (one.people.includes(person) && (await mayStillHear(channel, one, person, root))) theirs.push(one);
			if (theirs.length === 0) continue;
			await store.deliver(
				{
					channel,
					event: "summary",
					...summaryText(theirs),
					priority: EVENT_PRIORITY.summary,
					people: [person],
					attempts: ATTEMPTS,
				},
				root,
			);
		}
	});
}

/** The summary of `missed`, the newest first. */
function summaryText(missed: readonly Missed[]): { readonly title: string; readonly message: string } {
	const lines = missed
		.toReversed()
		.slice(0, SUMMARY_LINES)
		.map(({ event, title }) => {
			if (event === "nudge") return title.length > SUMMARY_NUDGE ? `${title.slice(0, SUMMARY_NUDGE)}…` : title;
			const key = event === "failed" ? "lineFailed" : event === "needs-you" ? "lineNeedsYou" : "lineCompleted";
			return words.render(messages.message(key, title));
		});
	const more = missed.length - lines.length;
	if (more > 0) lines.push(words.render(messages.message("noteSummaryMore", String(more))));
	const title =
		missed.length === 1 ? messages.message("noteSummaryOne") : messages.message("noteSummary", String(missed.length));
	return { title: words.render(title), message: lines.join("\n") };
}

/** Counts a nudge of `channel` at `now`; refused past `MAX_NUDGES` in the window. */
function admitNudge(nudges: Map<string, number[]>, channel: string, now: number): void {
	const recent = (nudges.get(channel) ?? []).filter((at) => now - at < NUDGE_WINDOW_MS);
	if (recent.length >= MAX_NUDGES)
		throw invalid("args", "notify: too many notifications in a short time", {
			message: messages.message("tooManyNudges"),
		});
	nudges.set(channel, [...recent, now]);
}

/** Serves every channel's service worker: one script, at an address (so a scope) per channel. */
function serveWorker(host: FacetHost<PiRoamPrincipal>): void {
	const script = new TextEncoder().encode(SERVICE_WORKER);
	contribute(host, notifyPlugin.id("worker"), (self) => {
		self.contribute(Http, {
			routes: {
				[`GET ${WORKER_PATH}/:channel/sw.js`]: {
					// The browser fetches a worker's script itself, without the page's sign-in. The script is the same for all.
					public: true,
					// Saved, not shown: an inline answer has a `sandbox` CSP, under which a worker has no origin of its own.
					handler: async () => ({
						kind: "bytes",
						mime: "text/javascript; charset=utf-8",
						size: script.byteLength,
						read: async (offset, length) => script.subarray(offset, offset + length),
						download: "sw.js",
						headers: { "Cache-Control": "no-cache" },
					}),
				},
			},
		});
	});
}
