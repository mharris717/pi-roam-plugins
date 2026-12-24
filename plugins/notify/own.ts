// The wires between this plugin's own facets: not exported from `package.json`.

import {
	arr,
	bool,
	type EpochMs,
	method,
	num,
	obj,
	opt,
	PersonId,
	Server,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import type { PushId } from "./contract.ts";
import { notifyPlugin } from "./plugin.ts";

/**
 * A question or approval a session's agents are waiting on. `passed`: a question someone has written to the agent since:
 * a message is as good an answer as the form's (Telegram's only way to give one), and leaves the question open.
 */
export const OpenRequest = obj({ request: str({ min: 1, max: 200 }), raisedAt: num<EpochMs>(), passed: opt(bool()) });

/** The most open requests a worker reports: its newest page. */
export const MAX_OPEN_REQUESTS = 100;

/**
 * Where a session's worker says which of its requests are open. Workers only, and only about the session of the
 * worker's own principal: a session's row never says that it waits on someone, and only its worker may list these.
 */
export const RequestFeed = notifyPlugin.remote("request-feed", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: { ready: bool() },
	methods: { report: method(obj({ open: arr(OpenRequest, { max: MAX_OPEN_REQUESTS }) })) },
});

/**
 * Held by a page while its person is looking at session `session`: the tab is visible and in use. A person says it of
 * themselves only, and it silences only what would reach them.
 */
export const Viewing = notifyPlugin.remote(
	"viewing",
	{
		version: 1,
		params: { session: SessionId },
		hostAddress: () => Server(),
		admission: obj({ person: PersonId }),
		state: { seen: bool() },
	},
	{ linger: false },
);

/** The folder every channel's service worker is served from. */
export const WORKER_PATH = notifyPlugin.route("push");

/** The scope of channel `channel`'s service worker: its own, as a browser keeps one push key per registration. */
export function workerScope(channel: PushId): string {
	return `${WORKER_PATH}/${channel}/`;
}

/** The address of channel `channel`'s service worker. */
export function workerUrl(channel: PushId): string {
	return `${workerScope(channel)}sw.js`;
}
