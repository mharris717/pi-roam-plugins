// The scheduler's internal wire contracts: how a session's worker tells the server that a scheduled prompt's run ended,
// and how the server takes a prompt back that still waits there. Only this plugin's worker and server facets import it.

import { bool, method, nul, obj, oneOf, Server, Session, SessionId } from "@earendil-works/pi-roam/v1";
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

/** The scheduled prompts that wait in a session, served on its worker, for the server alone. */
export const WaitingPrompts = schedulerPlugin.remote("waiting-prompts", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** Takes run `run`'s prompt back while it waits behind another run; `false`: the agent has it, or it isn't there. */
		takeBack: method(obj({ run: RunId }), bool()),
	},
});
