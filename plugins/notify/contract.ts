// The notification channel kind (`rcarmo.notify.push`): one Pushover account, one ntfy topic, one set of Web Push devices or
// one webhook at a place, told when sessions at or below it finish, fail or need someone. Several channels at a place fan out.
// No secret is in any state: a reader sees whether keys are there, never what they are.

import {
	arr,
	bool,
	type EpochMs,
	editor,
	type IdOf,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { notifyPlugin } from "./plugin.ts";

/** How a channel reaches people. */
export const Service = oneOf("pushover", "ntfy", "webpush", "webhook");
export type Service = Static<typeof Service>;

/** How much a notification matters, least first. */
export const PRIORITIES = ["low", "normal", "high"] as const;
export const Priority = oneOf(...PRIORITIES);
export type Priority = Static<typeof Priority>;

/** What a notification is about: a finished or failed run, a session asking, an agent's own nudge,
 * what quiet hours held back, or a test. */
export const NotifyEvent = oneOf("completed", "failed", "needs-you", "nudge", "summary", "test");
export type NotifyEvent = Static<typeof NotifyEvent>;

/** A wall-clock time, `HH:MM`. */
export const ClockTime = str({ pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" });

/** When a channel stays silent, by the wall clock of `timeZone`; `highPasses` lets high priority through,
 * and `summary` sends one notification when they end, saying what was missed. */
export const QuietHours = obj({
	on: bool(),
	start: ClockTime,
	end: ClockTime,
	timeZone: str({ min: 1, max: 64 }),
	highPasses: bool(),
	summary: bool(),
});
export type QuietHours = Static<typeof QuietHours>;

const SETTING_FIELDS = {
	completed: bool(),
	failed: bool(),
	needsYou: bool(),
	nudges: bool(),
	/** A finished run shorter than this many seconds is not told; 0 tells every one. */
	minRunSeconds: int({ min: 0, max: 24 * 60 * 60 }),
	/** Minutes between reminders while a session still waits for someone (`MAX_REMINDERS` at most); 0: none. */
	remindMinutes: int({ min: 0, max: 24 * 60 }),
	/** Skips a notification for someone already looking at the session. */
	skipViewing: bool(),
	/** Anything less important is not sent here. */
	minPriority: Priority,
	quiet: QuietHours,
};

/** What a channel sends, and when. */
export const ChannelSettings = obj(SETTING_FIELDS);
export type ChannelSettings = Static<typeof ChannelSettings>;

/** A change of a channel's settings: each field given replaces its own, the others are kept. */
export const ChannelChange = obj({
	completed: opt(SETTING_FIELDS.completed),
	failed: opt(SETTING_FIELDS.failed),
	needsYou: opt(SETTING_FIELDS.needsYou),
	nudges: opt(SETTING_FIELDS.nudges),
	minRunSeconds: opt(SETTING_FIELDS.minRunSeconds),
	remindMinutes: opt(SETTING_FIELDS.remindMinutes),
	skipViewing: opt(SETTING_FIELDS.skipViewing),
	minPriority: opt(SETTING_FIELDS.minPriority),
	quiet: opt(SETTING_FIELDS.quiet),
});
export type ChannelChange = Static<typeof ChannelChange>;

export const DEFAULT_SETTINGS: ChannelSettings = {
	completed: true,
	failed: true,
	needsYou: true,
	nudges: true,
	minRunSeconds: 0,
	remindMinutes: 0,
	skipViewing: true,
	minPriority: "low",
	quiet: { on: false, start: "22:00", end: "08:00", timeZone: "UTC", highPasses: true, summary: true },
};

/** How a delivery ended. `status` is the HTTP status the service refused it with. */
export const DeliveryOutcome = oneOf("sent", "refused", "unreachable", "not-set-up", "blocked");
export type DeliveryOutcome = Static<typeof DeliveryOutcome>;

/** A channel's last delivery. */
export const Delivery = obj({
	at: num<EpochMs>(),
	event: NotifyEvent,
	outcome: DeliveryOutcome,
	status: opt(int({ min: 100, max: 599 })),
});
export type Delivery = Static<typeof Delivery>;

/** Why a channel kept a notification back. */
export const HeldWhy = oneOf("off", "priority", "quiet-hours", "viewing");
export type HeldWhy = Static<typeof HeldWhy>;

/** What became of an agent's nudge: the delivery's outcome, or held back by the channel's settings. */
export const SendReceipt = obj({
	outcome: union([DeliveryOutcome, oneOf("held")]),
	why: opt(HeldWhy),
	status: opt(int({ min: 100, max: 599 })),
});
export type SendReceipt = Static<typeof SendReceipt>;

/** An agent's nudge. */
export const SEND_FIELDS = {
	title: str({ min: 1, max: 120 }),
	message: str({ min: 1, max: 1000 }),
	priority: opt(Priority),
};

/** A browser that gets a Web Push channel's notifications, as an editor sees it: never its endpoint or keys. */
export const Device = obj({
	id: str({ min: 1, max: 64 }),
	label: str({ min: 1, max: 80 }),
	person: PersonId,
	addedAt: num<EpochMs>(),
});
export type Device = Static<typeof Device>;

/** The most devices one channel keeps. */
export const MAX_DEVICES = 20;

/** A browser's push subscription, as `PushSubscription.toJSON()` gives it. */
export const SubscriptionInput = obj({
	endpoint: str({ min: 1, max: 2048 }),
	p256dh: str({ min: 1, max: 200 }),
	auth: str({ min: 1, max: 100 }),
});
export type SubscriptionInput = Static<typeof SubscriptionInput>;

/** What a new channel takes. The address of a webhook or an ntfy topic is fixed at its make: another address is another channel. */
export const PushInput = obj({ service: Service, url: opt(str({ min: 1, max: 2048 })) });
export type PushInput = Static<typeof PushInput>;

/** A notification channel. People at Editor make and set one up; agents given it may only send. */
export const PushKind = notifyPlugin.thing("push", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: {
		service: Service,
		/** Where it goes, without anything secret: the service's name or the address's host. */
		destination: str(),
		/** Whether it can send: its keys are saved, a device is added, or it needs neither. */
		ready: bool(),
		/** Whether its keys are saved: Pushover's, an ntfy access token or a webhook's signing secret. */
		keySaved: bool(),
		settings: ChannelSettings,
		last: union([Delivery, nul()]),
		/** The webhook's or ntfy topic's whole address, `""` for another service. */
		address: str(),
		devices: arr(Device),
		/** The public half of the channel's Web Push key, `""` for another service. */
		vapidKey: str(),
	},
	methods: {
		/** Sends an agent's own notification, unless the channel's settings hold it back. */
		send: method(obj(SEND_FIELDS), SendReceipt),
		configure: method(ChannelChange, ChannelSettings),
		/**
		 * Saves Pushover's application token and user key, or an ntfy access token or a webhook's signing secret as
		 * `token` (empty: none any more), replacing what was there.
		 */
		setKeys: method(obj({ token: str({ max: 200 }), user: opt(str({ max: 200 })) })),
		/** Sends a test notification now, whatever the settings hold back. */
		test: method(obj({}), Delivery),
		/** Adds the caller's browser, or refreshes it when its endpoint is known already. */
		addDevice: method(obj({ label: str({ min: 1, max: 80 }), subscription: SubscriptionInput }), Device),
		removeDevice: method(obj({ id: str({ min: 1, max: 64 }) })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["service", "destination", "ready", "keySaved", "settings", "last"],
			atLeast: viewer,
		},
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read", "send"], atLeast: participant },
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "address", "devices", "vapidKey", "configure", "setKeys", "test", "addDevice", "removeDevice"],
			atLeast: editor,
		},
	},
	input: PushInput,
});

/** A notification channel's id. */
export type PushId = IdOf<typeof PushKind>;
export const PushId = str<PushId>();
