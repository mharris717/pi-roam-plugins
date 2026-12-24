// What device policy needs of both kinds: each runs a URL (a browser its home page, a display its server's address), and
// a thing whose recorded fact got lost is settled again from its stored value.

import type { Ctx, PiRoamPrincipal, Reference, ThingId } from "@earendil-works/pi-roam/v1";
import { sameRuns, type ThingRuns, type Things } from "@earendil-works/pi-roam/v1/server";

/** What a thing at `url` runs. */
export function runsUrl(url: string): ThingRuns {
	return { kind: "url", url };
}

/** Settles `thing`'s fact as `url` (none stored: it stays closed), unless it says so already. */
export async function recoverRuns(
	things: Reference<typeof Things>,
	thing: ThingId,
	url: string | undefined,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const row = await things.judgedRow({ thing }, ctx);
	if (row === null) return;
	if (url !== undefined && row.runs !== undefined && sameRuns(row.runs, runsUrl(url))) return;
	const { token } = await things.markRuns({ thing }, ctx);
	const current =
		url === undefined
			? ({ kind: "unknown", why: "no stored address" } as const)
			: ({ kind: "known", runs: runsUrl(url) } as const);
	await things.settleRuns({ thing, token, current }, ctx);
}
