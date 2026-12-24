// The vault view's piece of the address: none (the list) or an open entry's UUID, so Back returns to the list.

import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

/** The open entry's UUID, `undefined` on the list. */
export type OpenEntry = string | undefined;

export const VaultRoute: RouteShape<OpenEntry> = {
	parse: (segments) => {
		if (segments.length === 0) return { value: undefined, inner: [] };
		return segments.length === 1 ? { value: segments[0], inner: [] } : undefined;
	},
	format: (entry) => (entry === undefined ? [] : [entry]),
};
