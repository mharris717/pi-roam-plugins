// The scheduler's internal wire contract: how a session's worker tells the server that a scheduled prompt's run ended.
// Only this plugin's worker and server facets import it.

import { method, nul, obj, oneOf, Server, SessionId } from "@earendil-works/pi-roam/v1";
import { RunId } from "./contract.ts";
import { schedulerPlugin } from "./plugin.ts";

/** Takes a session's worker only, whose session is its own sign-in's, never what it says. */
export const RunReports = schedulerPlugin.remote("run-reports", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: {
		/** Run `run`'s prompt was answered, its run failed, or someone stopped it. */
		ended: method(obj({ run: RunId, status: oneOf("done", "failed", "stopped") }), nul()),
	},
});
