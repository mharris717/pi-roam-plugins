// Between this plugin's worker and server facets only; not exported from `package.json`.

import { bool, method, obj, Server, SessionId } from "@earendil-works/pi-roam/v1";
import { dreamPlugin } from "./plugin.ts";

/**
 * What a session's worker asks the server about its own session: `dreaming` is whether Dream made it to consolidate
 * notes. Such a session reads other sessions' words, so its agent gets no tools. The answer never changes for a session
 * that has said anything: Dream records its session before it sends to it.
 */
export const DreamGate = dreamPlugin.remote("gate", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: { dreaming: method(obj({}), bool()) },
});
