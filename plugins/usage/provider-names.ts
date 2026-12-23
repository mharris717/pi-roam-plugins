// The names of the providers in Pi Roam's usage ledgers.

import { BUILT_IN_PROVIDERS, COMPATIBLE_NAME, COMPATIBLE_TYPE } from "@earendil-works/pi-roam/v1/providers";
import type { ProviderName } from "./store.ts";

/** A thing's id, as opposed to a provider type's name. */
const THING_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * What provider type `id` is called. Pi Roam's ledgers name a request's provider by its type (`anthropic`,
 * `compatible`), so every login of one type is one provider here; a compatible endpoint, and another plugin's
 * kind, come with their thing's id.
 */
export function providerTypeNamed(id: string): ProviderName | undefined {
	if (THING_ID.test(id)) return undefined;
	const name =
		id === COMPATIBLE_TYPE
			? COMPATIBLE_NAME
			: BUILT_IN_PROVIDERS.find(({ providerType }) => providerType === id)?.name;
	return { kind: `pi.providers.${id}`, name: name ?? id };
}
