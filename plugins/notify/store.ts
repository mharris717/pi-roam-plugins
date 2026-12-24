// The channels' data and deliveries (`rcarmo.notify.channels`): one document per channel, keyed by its thing. Secrets
// (Pushover's keys, the VAPID private key, each device's subscription) are in Pi's Secrets, bound to the channel, and
// the document keeps their tokens only: they are read here, for one delivery, and never leave this object.
//
// Device policy judges a channel by the address it posts to: Pushover's, the webhook's, or for browsers' push services
// Google's; a device at another push service is judged by its own endpoint before it is added and at every delivery.

import {
	arr,
	type Context,
	type EpochMs,
	epochNow,
	type FacetHost,
	int,
	invalid,
	keyed,
	method,
	nul,
	num,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	sleep,
	str,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	PublicAddresses,
	policyNow,
	policyRefusal,
	policySnapshot,
	runBlock,
	sameRuns,
	ThingBlocks,
	ThingKinds,
	type ThingRuns,
	Things,
	writeBlock,
} from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	ChannelChange,
	ChannelSettings,
	DEFAULT_SETTINGS,
	Delivery,
	Device,
	MAX_DEVICES,
	NotifyEvent,
	Priority,
	PushId,
	PushKind,
	Service,
	SubscriptionInput,
} from "./contract.ts";
import {
	type Fetch,
	type Note,
	PUSHOVER_URL,
	type PushoverKeys,
	type Sent,
	sendNtfy,
	sendPushover,
	sendWebhook,
	sendWebPush,
} from "./deliver.ts";
import { messages } from "./messages.ts";
import { notifyPlugin } from "./plugin.ts";
import { knownTimeZone } from "./routing.ts";
import { isUsableSubscription, newVapidKeys, type VapidKeys } from "./webpush.ts";

/** A device as stored: `token` names its subscription in Secrets. */
const StoredDevice = obj({ id: str(), label: str(), person: PersonId, addedAt: num<EpochMs>(), token: str() });

/** What quiet hours held back, for the summary when they end: a session's newest notice, or an agent's own as `title`. */
const Missed = obj({ event: NotifyEvent, session: opt(SessionId), title: str(), people: arr(PersonId) });
export type Missed = Static<typeof Missed>;

/** The most notices a summary speaks of; the oldest go first. */
const MAX_MISSED = 50;

const Stored = obj({
	service: Service,
	url: str(),
	/** The person who made it: who it speaks to, and whose access decides which sessions it speaks of. */
	person: PersonId,
	settings: ChannelSettings,
	/** The Secrets token of the service's keys (Pushover's, an access token, a signing secret, the VAPID private key); `""`: none. */
	keys: str(),
	vapidKey: str(),
	devices: arr(StoredDevice),
	last: union([Delivery, nul()]),
	missed: arr(Missed),
});

/** A channel's stored data. */
export type StoredChannel = Static<typeof Stored>;

/** The initial document's person: no channel is made without one, so none is ever stored with it. */
const NOBODY = "" as PersonId;

const ChannelDocs = notifyPlugin.document("channels", {
	schema: Stored,
	version: 1,
	keyed: true,
	persist: true,
	initial: (): StoredChannel => ({
		service: "webhook",
		url: "",
		person: NOBODY,
		settings: { ...DEFAULT_SETTINGS, quiet: { ...DEFAULT_SETTINGS.quiet } },
		keys: "",
		vapidKey: "",
		devices: [],
		last: null,
		missed: [],
	}),
	checkpointWhen: () => true,
});

/** What a delivery is asked for. */
const DeliverArgs = obj({
	channel: PushId,
	event: NotifyEvent,
	title: str(),
	message: str(),
	priority: Priority,
	session: opt(SessionId),
	/** Whose devices of a Web Push channel get it; left out, everyone's. */
	people: opt(arr(PersonId)),
	/** How often it is tried in all, a few seconds apart. */
	attempts: int({ min: 1, max: 5 }),
});

/** The channels' data and everything done with it. */
export const Channels = notifyPlugin.local("channel-store", {
	version: 1,
	params: {},
	members: {
		channels: keyed(Stored),
		ids: method(obj({}), arr(PushId)),
		make: method(obj({ channel: PushId, service: Service, url: str(), person: PersonId })),
		configure: method(obj({ channel: PushId, change: ChannelChange }), ChannelSettings),
		setKeys: method(obj({ channel: PushId, token: str(), user: opt(str()) })),
		addDevice: method(
			obj({ channel: PushId, person: PersonId, label: str(), subscription: SubscriptionInput }),
			Device,
		),
		removeDevices: method(obj({ channel: PushId, ids: arr(str()) })),
		deliver: method(DeliverArgs, Delivery),
		/** Keeps a notice quiet hours held back, in the place of an older one about its session; an agent's own replaces none. */
		miss: method(obj({ channel: PushId, missed: Missed })),
		/** Hands over what was held back, and forgets it. */
		takeMissed: method(obj({ channel: PushId }), arr(Missed)),
		/** Settles what device policy knows of the channel's address (see `RunsHooks.recover`). */
		recover: method(obj({ channel: PushId })),
		clear: method(obj({ channel: PushId })),
	},
});

/** What a channel posts to, as device policy judges it. */
export function runsOfChannel(service: Service, url: string): ThingRuns {
	switch (service) {
		case "pushover":
			return { kind: "url", url: PUSHOVER_URL };
		case "webpush":
			return { kind: "url", url: "https://fcm.googleapis.com/" };
		case "ntfy":
		case "webhook":
			return { kind: "url", url };
	}
}

/** A webhook's address as it is kept; `undefined` for one that isn't. */
export function webhookAddress(text: string): string | undefined {
	const trimmed = text.trim();
	if (!URL.canParse(trimmed)) return undefined;
	const url = new URL(trimmed);
	if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
	if (url.username !== "" || url.password !== "") return undefined;
	url.hash = "";
	return url.href;
}

/** An ntfy topic's address as it is kept (`https://ntfy.sh/my-topic`); `undefined` for one that isn't. */
export function topicAddress(text: string): string | undefined {
	const address = webhookAddress(text);
	if (address === undefined) return undefined;
	const { pathname, search } = new URL(address);
	return search === "" && /^\/[-_A-Za-z0-9]{1,64}$/.test(pathname) ? address : undefined;
}

/** Whether channel data `stored` has what its service needs to send. */
export function isReady(stored: StoredChannel): boolean {
	switch (stored.service) {
		case "pushover":
			return stored.keys !== "";
		case "webpush":
			return stored.devices.length > 0;
		case "ntfy":
		case "webhook":
			return stored.url !== "";
	}
}

const PUSHOVER_KEY = /^[A-Za-z0-9]{30}$/;
/** An ntfy access token or a webhook's signing secret: printable, as a header needs it. */
const TOKEN = /^[!-~]{1,200}$/;
const RETRY_DELAYS_MS = [2_000, 8_000, 30_000, 60_000];

/** The path session `session` opens at. */
function sessionPath(session: SessionId | undefined): string {
	return session === undefined ? "/" : `/at/w/${encodeURIComponent(session)}`;
}

const encode = (value: object) => new TextEncoder().encode(JSON.stringify(value));
// Written by `encode` of the same type, and sealed by Secrets in between.
const decode = <T>(bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes)) as T;

function refuse(
	why: string,
	key: "badKeys" | "badToken" | "badDevice" | "badTimeZone" | "wrongService" | "tooManyDevices",
) {
	return invalid("args", `notify: ${why}`, { message: messages.message(key) });
}

/** Serves `Channels` on `host`, sending with `fetch`. */
export function serveChannels(host: FacetHost<PiRoamPrincipal>, fetch: Fetch): void {
	host.serve(Channels, (_params, self) => {
		const channels = self.document(ChannelDocs);
		const secrets = self.get(Secrets, {});
		const things = self.get(Things, {});
		const kinds = self.registry(ThingKinds);
		const policy = policySnapshot(self);
		const addresses = self.registry(PublicAddresses);

		/** Changes channel `channel`'s document, one that was made: a write that comes after it went makes none. */
		const change = async (channel: PushId, edit: (draft: StoredChannel) => void, ctx: Context) => {
			if ((await channels.get(channel, ctx)) === undefined) throw gone(channel);
			await channels.change(channel, edit, ctx);
		};
		const stored = async (channel: PushId, ctx: Context): Promise<StoredChannel> => {
			const found = await channels.get(channel, ctx);
			if (found === undefined) throw gone(channel);
			return found;
		};
		/** Removes secrets nothing names any more; one left behind goes with its channel. */
		const forget = async (channel: PushId, tokens: readonly string[], ctx: Context) => {
			for (const token of tokens) await secrets.remove({ thing: channel, token }, ctx).catch(() => undefined);
		};
		/** Why device policy refuses channel `channel` the push endpoint `url` now; `undefined`: it doesn't. */
		const endpointBlock = async (channel: PushId, url: string, ctx: Context) => {
			const facts = kinds.value.get(PushKind.name)?.value.policy;
			const row = await things.judgedRow({ thing: channel }, ctx);
			if (facts === undefined || row === null) return { reason: "unregistered" } as const;
			return writeBlock(policyNow(policy), facts, row, { kind: "url", url }, { kind: "caller" });
		};
		const publicUrl = (path: string): string | undefined => {
			const address = addresses.value[0];
			if (address === undefined) return undefined;
			return `${(address.kind === "relay" ? address.base : address.origin).replace(/\/+$/, "")}${path}`;
		};
		const removeDevices = async (channel: PushId, ids: readonly string[], ctx: Context) => {
			const removed: string[] = [];
			await change(
				channel,
				(draft) => {
					removed.length = 0;
					for (const { id, token } of draft.devices) if (ids.includes(id)) removed.push(token);
					draft.devices = draft.devices.filter(({ id }) => !ids.includes(id));
				},
				ctx,
			);
			await forget(channel, removed, ctx);
		};

		/** One try at every address of `channel` still left to reach. */
		const attempt = async (
			channel: PushId,
			data: StoredChannel,
			note: Note,
			targets: readonly StoredChannel["devices"][number][],
			ctx: Context,
		): Promise<{ readonly sent: readonly Sent[]; readonly left: readonly StoredChannel["devices"][number][] }> => {
			const signal = ctx.abortSignal;
			switch (data.service) {
				case "ntfy":
				case "webhook": {
					const send = data.service === "ntfy" ? sendNtfy : sendWebhook;
					const sent =
						data.keys === ""
							? await send(fetch, data.url, undefined, note, signal)
							: await withSecret(
									secrets,
									{ thing: channel, token: data.keys },
									(bytes) => send(fetch, data.url, decode<{ token: string }>(bytes).token, note, signal),
									ctx,
								);
					return { sent: [sent], left: [] };
				}
				case "pushover": {
					const sent = await withSecret(
						secrets,
						{ thing: channel, token: data.keys },
						(bytes) => sendPushover(fetch, decode<PushoverKeys>(bytes), note, signal),
						ctx,
					);
					return { sent: [sent], left: [] };
				}
				case "webpush": {
					const keys = await withSecret(
						secrets,
						{ thing: channel, token: data.keys },
						(bytes) => decode<VapidKeys>(bytes),
						ctx,
					);
					const sent = await Promise.all(
						targets.map(async ({ token }): Promise<Sent> => {
							const subscription = await withSecret(
								secrets,
								{ thing: channel, token },
								(bytes) => decode<SubscriptionInput>(bytes),
								ctx,
							);
							if ((await endpointBlock(channel, subscription.endpoint, ctx)) !== undefined)
								return { outcome: "blocked" };
							return sendWebPush(fetch, keys, subscription, note, signal);
						}),
					);
					const over = targets.filter((_device, index) => sent[index]?.gone === true).map(({ id }) => id);
					if (over.length > 0) await removeDevices(channel, over, ctx);
					return { sent, left: targets.filter((_device, index) => sent[index]?.retry === true) };
				}
			}
		};

		return {
			channels,
			ids: async (_args, ctx) => {
				const ids: PushId[] = [];
				// The documents are keyed by their channel's id (`channel` of every write).
				for await (const key of channels.keys(ctx)) ids.push(key as PushId);
				return ids;
			},
			make: async ({ channel, service, url, person }, ctx) => {
				let keys = "";
				let vapidKey = "";
				if (service === "webpush") {
					const made = newVapidKeys();
					vapidKey = made.publicKey;
					keys = await secrets.put({ thing: channel, value: encode(made) }, ctx);
				}
				await channels.change(
					channel,
					(draft) => {
						draft.service = service;
						draft.url = url;
						draft.person = person;
						draft.keys = keys;
						draft.vapidKey = vapidKey;
					},
					ctx,
				);
				return null;
			},
			configure: async ({ channel, change: next }, ctx) => {
				if (next.quiet !== undefined && !knownTimeZone(next.quiet.timeZone))
					throw refuse("an unknown time zone", "badTimeZone");
				await change(
					channel,
					(draft) => {
						draft.settings = { ...draft.settings, ...next };
					},
					ctx,
				);
				return (await stored(channel, ctx)).settings;
			},
			setKeys: async ({ channel, token, user }, ctx) => {
				const { service } = await stored(channel, ctx);
				if (service === "webpush") throw refuse("a Web Push channel makes its own keys", "wrongService");
				const keys: PushoverKeys = { token: token.trim(), user: user?.trim() ?? "" };
				// Said without the values: a refusal reaches logs.
				if (service === "pushover") {
					if (!PUSHOVER_KEY.test(keys.token) || !PUSHOVER_KEY.test(keys.user))
						throw refuse("not Pushover keys", "badKeys");
				} else if (keys.token !== "" && !TOKEN.test(keys.token)) throw refuse("not a usable token", "badToken");
				const next = keys.token === "" ? "" : await secrets.put({ thing: channel, value: encode(keys) }, ctx);
				let before = "";
				try {
					await change(
						channel,
						(draft) => {
							before = draft.keys;
							draft.keys = next;
						},
						ctx,
					);
				} catch (error) {
					if (next !== "") await forget(channel, [next], ctx);
					throw error;
				}
				if (before !== "") await forget(channel, [before], ctx);
				return null;
			},
			addDevice: async ({ channel, person, label, subscription }, ctx) => {
				const data = await stored(channel, ctx);
				if (data.service !== "webpush") throw refuse("no Web Push channel", "wrongService");
				if (!isUsableSubscription(subscription)) throw refuse("not a usable push subscription", "badDevice");
				const block = await endpointBlock(channel, subscription.endpoint, ctx);
				if (block !== undefined) throw policyRefusal(PushKind.name, block);
				// The same browser again (its keys renewed, or added twice): the one before goes.
				const same: string[] = [];
				for (const { id, token } of data.devices) {
					const { endpoint } = await withSecret(
						secrets,
						{ thing: channel, token },
						(bytes) => decode<SubscriptionInput>(bytes),
						ctx,
					);
					if (endpoint === subscription.endpoint) same.push(id);
				}
				const token = await secrets.put({ thing: channel, value: encode(subscription) }, ctx);
				const device: Device = { id: uuidv7(), label, person, addedAt: epochNow() };
				const replaced: string[] = [];
				try {
					await change(
						channel,
						(draft) => {
							replaced.length = 0;
							for (const old of draft.devices) if (same.includes(old.id)) replaced.push(old.token);
							const others = draft.devices.filter(({ id }) => !same.includes(id));
							if (others.length >= MAX_DEVICES) throw refuse("too many devices", "tooManyDevices");
							draft.devices = [...others, { ...device, token }];
						},
						ctx,
					);
				} catch (error) {
					await forget(channel, [token], ctx);
					throw error;
				}
				await forget(channel, replaced, ctx);
				return device;
			},
			removeDevices: async ({ channel, ids }, ctx) => {
				await removeDevices(channel, ids, ctx);
				return null;
			},
			deliver: async ({ channel, event, title, message, priority, session, people, attempts }, ctx) => {
				const data = await stored(channel, ctx);
				const path = sessionPath(session);
				const note: Note = {
					event,
					title,
					message,
					priority,
					session,
					path,
					url: publicUrl(path),
					at: epochNow(),
				};
				const finish = async (outcome: Delivery["outcome"], status?: number): Promise<Delivery> => {
					const last: Delivery = {
						at: epochNow(),
						event,
						outcome,
						...(status === undefined ? {} : { status }),
					};
					await change(
						channel,
						(draft) => {
							draft.last = last;
						},
						ctx,
					);
					return last;
				};
				if (!isReady(data)) return finish("not-set-up");
				let targets = data.devices.filter(({ person }) => people === undefined || people.includes(person));
				if (data.service === "webpush" && targets.length === 0) return finish("not-set-up");
				const blocks = await ctx.get(ThingBlocks, { thing: channel, kind: PushKind.name });
				const runs = runsOfChannel(data.service, data.url);
				let best: Sent = { outcome: "unreachable" };
				for (let tried = 1; ; tried++) {
					// Judged again at each try: a policy narrowed while it waited stops the next one.
					if (runBlock(blocks.judged.value, runs) !== undefined) return finish("blocked");
					const { sent, left } = await attempt(channel, data, note, targets, ctx);
					best = [best, ...sent].reduce(better);
					const again = data.service === "webpush" ? left.length > 0 : sent.some(({ retry }) => retry === true);
					if (!again || tried >= attempts) return finish(best.outcome, best.status);
					if (data.service === "webpush") targets = [...left];
					await sleep(RETRY_DELAYS_MS[tried - 1] ?? 60_000, ctx);
				}
			},
			miss: async ({ channel, missed }, ctx) => {
				await change(
					channel,
					(draft) => {
						const others = draft.missed.filter(
							({ event, session }) =>
								missed.event === "nudge" || event === "nudge" || session !== missed.session,
						);
						draft.missed = [...others, missed].slice(-MAX_MISSED);
					},
					ctx,
				);
				return null;
			},
			takeMissed: async ({ channel }, ctx) => {
				if ((await stored(channel, ctx)).missed.length === 0) return [];
				const missed: Missed[] = [];
				await change(
					channel,
					(draft) => {
						missed.length = 0;
						for (const one of draft.missed) missed.push({ ...one, people: [...one.people] });
						draft.missed = [];
					},
					ctx,
				);
				return missed;
			},
			recover: async ({ channel }, ctx) => {
				const row = await things.judgedRow({ thing: channel }, ctx);
				const data = await channels.get(channel, ctx);
				if (row === null || data === undefined) return null;
				const runs = runsOfChannel(data.service, data.url);
				if (row.runs !== undefined && sameRuns(row.runs, runs)) return null;
				const { token } = await things.markRuns({ thing: channel }, ctx);
				await things.settleRuns({ thing: channel, token, current: { kind: "known", runs } }, ctx);
				return null;
			},
			clear: async ({ channel }, ctx) => {
				// Its secrets go with the thing (Secrets retires a deleted thing's own).
				await channels.retire(channel, ctx);
				return null;
			},
		};
	});
}

function gone(channel: PushId) {
	return invalid("args", `notify: ${channel} is no channel any more`);
}

/** How well a delivery to several devices went, best first: one that arrived is one the person has. */
const RANK: Readonly<Record<Sent["outcome"], number>> = { sent: 0, refused: 1, blocked: 2, unreachable: 3 };

function better(a: Sent, b: Sent): Sent {
	return RANK[b.outcome] < RANK[a.outcome] ? b : a;
}
