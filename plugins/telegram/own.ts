// What the bridge's two directions share (`inbound.ts`, `outbound.ts`), on the server.

import type { Host, PiRoamPrincipal, Reference } from "@earendil-works/pi-roam/v1";
import type { Machines } from "./files.ts";
import type { LinkKey, TelegramStore } from "./store.ts";

/** What the bridge works with: the store, the things layer, the machines, and the server's host to act on sessions. */
export type Bridge = Machines & {
	readonly host: Pick<Host<PiRoamPrincipal>, "root">;
	readonly store: Reference<typeof TelegramStore>;
	/** The draft each linked chat shows now, by `linkName`: a Stop pressed on another one is too late. */
	readonly drafts: Map<string, number>;
	/** The linked chats, by `linkName`, whose own Stop ended the run going on: they were told so already. */
	readonly stopped: Set<string>;
};

/** A link's key as one text. */
export function linkName({ bot, chat, topic }: LinkKey): string {
	return `${bot} ${chat} ${topic}`;
}
