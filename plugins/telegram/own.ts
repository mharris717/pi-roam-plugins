// What the bridge's two directions share (`inbound.ts`, `outbound.ts`), on the server.

import type { Host, PiRoamPrincipal, Reference } from "@earendil-works/pi-roam/v1";
import type { Machines } from "./files.ts";
import type { TelegramStore } from "./store.ts";

/** What the bridge works with: the store, the things layer, the machines, and the server's host to act on sessions. */
export type Bridge = Machines & {
	readonly host: Pick<Host<PiRoamPrincipal>, "root">;
	readonly store: Reference<typeof TelegramStore>;
};
