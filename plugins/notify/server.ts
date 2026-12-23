// Server facet for `rcarmo.notify`: serves the channel kind, follows every session for the moments worth telling
// (`tracker.ts`), takes open requests from the sessions' workers, and serves the devices' service worker.
//
// A channel speaks only of sessions its people can open: for each moment, each person of a channel is asked for what
// they are given of the channel inside that session, which is nothing where they have no role, where the session isn't
// at or below the channel's place, where the channel is hidden, and while device policy blocks it.

import {
	allow,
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
import { Http, ServerRuntime, serveSelections, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type NotifyEvent, type Priority, PushKind, Service } from "./contract.ts";
import { messages } from "./messages.ts";
import { RequestFeed, Viewing, WORKER_PATH } from "./own.ts";
import { notifyPlugin } from "./plugin.ts";
import { EVENT_PRIORITY, heldBack } from "./routing.ts";
import { Channels, isReady, runsOfChannel, serveChannels, webhookAddress } from "./store.ts";
import { SERVICE_WORKER } from "./sw.ts";
import { type Moment, type SessionFacts, SessionTracker } from "./tracker.ts";

/** Every session, the last touched first: whatever just happened is on the first page. */
const RecentSessions = notifyPlugin.selection("recent-sessions", {
	kinds: [SessionWorkspace],
	depth: "everything",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

/** A make's input once checked: what device policy judges and `making` stores. */
const Prepared = obj({ service: Service, url: str() });

/** An agent's nudges a channel takes in `NUDGE_WINDOW_MS`: a loop can't use up a Pushover quota or a person's patience. */
const MAX_NUDGES = 20;
const NUDGE_WINDOW_MS = 10 * 60 * 1000;

const FOLLOW_RETRY_MS = 5_000;
const ATTEMPTS = 4;

/** `messages` in English: a notification is for whoever has the device, not for a page with a language. */
const words = messages.in(undefined);
const NOTE_TEXT = {
	completed: messages.message("noteCompleted"),
	failed: messages.message("noteFailed"),
	"needs-you": messages.message("noteNeedsYou"),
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
	serveSelections(host, [RecentSessions]);
	serveWorker(host);

	thingServer(host, PushKind, {
		policy: {
			restrict: {
				runs: {
					prepared: Prepared,
					prepare: async ({ service, url }) => {
						if (service !== "webhook") return { service, url: "" };
						const address = webhookAddress(url ?? "");
						if (address === undefined)
							throw invalid("args", "notify: not a webhook address", { message: messages.message("badUrl") });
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
						if (service === "webhook") return url === "" ? "" : new URL(url).host;
						return words.render(messages.message(service === "pushover" ? "servicePushover" : "serviceWebpush"));
					}),
				ready: () => self.derive([stored], ([value]) => isReady(value)),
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
					if (why !== undefined) return { outcome: "held", why };
					const people = peopleOf(data).filter(
						(person) => !(data.settings.skipViewing && session !== undefined && viewers.has(session, person)),
					);
					if (people.length === 0 && peopleOf(data).length > 0) return { outcome: "held", why: "viewing" };
					admitNudge(nudges, thing, epochNow());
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
				setKeys: ({ token, user }, ctx) => store.setKeys({ channel: thing, token, user }, ctx),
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
			const following = new SessionTracker(epochNow(), (moment) => {
				void runtime.value.host
					.root((root) => tell(moment, viewers, root), ctx)
					.catch((error: unknown) => {
						if (ctx.abortSignal?.aborted !== true) reportError("notify: telling of a session", error, ctx);
					});
			});
			tracker = following;
			const over = () => ctx.abortSignal?.aborted === true;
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
			}
		});
	});
});

type Root = Parameters<Parameters<Host<PiRoamPrincipal>["root"]>[0]>[0];

/** Hands `tracker` the sessions, now and at each change, until `context` ends. */
async function follow(
	host: Pick<Host<PiRoamPrincipal>, "root">,
	tracker: SessionTracker,
	context: Parameters<Host<PiRoamPrincipal>["root"]>[1],
): Promise<void> {
	await host.root(async (root) => {
		const held = await root.get(SelectionList, {
			screen: notifyPlugin.id("follower"),
			selection: RecentSessions.name,
			workspace: PI_WORKSPACE,
		});
		const read = () => tracker.observe(held.list.value.rows.map(factsOf));
		const watch = await held.list.watch(root);
		try {
			watch.start(async () => read());
			read();
			await untilAborted(root);
		} finally {
			await watch.stop();
			held.release();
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

/** Sends `moment` through every channel that covers its session and whose settings let it pass. */
async function tell(moment: Moment, viewers: Viewers, root: Root): Promise<void> {
	// The tracker's sessions come from `sessionOf` and a worker's own principal.
	const session = moment.session as SessionId;
	const store = await root.get(Channels, {});
	const things = await root.get(Things, {});
	const event: NotifyEvent = moment.event;
	const priority: Priority = EVENT_PRIORITY[event];
	const ids = await store.ids({}, root);
	await Promise.all(
		ids.map(async (channel) => {
			try {
				const data = await store.channels.get(channel, root);
				if (data === undefined || !isReady(data)) return;
				if (heldBack(data.settings, event, priority, epochNow()) !== undefined) return;
				const people: PersonId[] = [];
				for (const person of peopleOf(data)) {
					if (data.settings.skipViewing && viewers.has(session, person)) continue;
					const answer = await things.answerOf(
						{ workspace: session, thing: channel, callerKey: callerKeyOf({ kind: "person", person }) },
						root,
					);
					if (answer?.ticks.includes("read") === true) people.push(person);
				}
				if (people.length === 0) return;
				await store.deliver(
					{
						channel,
						event,
						title: moment.name ?? words.render(messages.message("noteSession")),
						message: words.render(NOTE_TEXT[moment.event]),
						priority,
						session,
						people,
						attempts: ATTEMPTS,
					},
					root,
				);
			} catch (error) {
				if (root.abortSignal?.aborted === true) return;
				// One channel's trouble (removed meanwhile, its vault locked) is not the others'.
				reportError(`notify: ${channel} couldn't deliver`, error, root);
			}
		}),
	);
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
