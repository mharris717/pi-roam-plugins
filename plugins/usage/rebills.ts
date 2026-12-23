// Finds prompt-cache misses: a request that paid again for prompt tokens the request before it had left in the cache.

import type { EntryRecord, Usage } from "@earendil-works/pi-roam/v1/worker";
import type { Rebill, RebillCause } from "./contract.ts";

/** A smaller miss is not reported: providers cache in blocks, and a request's last ones may not be written. */
export const MIN_REBILLED_TOKENS = 4_000;
/** The share of the cached prompt that must be missing. */
export const MIN_REBILLED_SHARE = 0.2;
/** How long providers keep a prompt cached, unless the request asked for an hour. */
const SHORT_RETENTION_MS = 5 * 60_000;
const LONG_RETENTION_MS = 60 * 60_000;

interface Request {
	readonly at: number;
	readonly provider: string;
	readonly model: string;
	readonly usage: Usage;
}

function promptOf(usage: Usage): number {
	return usage.input + usage.cacheRead + usage.cacheWrite;
}

function causeOf(before: Request, now: Request, promptChanged: boolean): RebillCause {
	if (before.provider !== now.provider || before.model !== now.model) return "model";
	const retention = (before.usage.cacheWrite1h ?? 0) > 0 ? LONG_RETENTION_MS : SHORT_RETENTION_MS;
	if (now.at - before.at > retention) return "idle";
	return promptChanged ? "prompt" : "unknown";
}

/** Reads one conversation's entries, oldest first. */
export class CacheFollower {
	#before: Request | undefined;
	#promptChanged = false;

	/** What `entry`'s request paid again, if it is a request that did. */
	follow(entry: EntryRecord): Omit<Rebill, "id"> | undefined {
		if (entry.head !== undefined || (entry.edits?.length ?? 0) > 0) {
			// A compaction, reset or edit replaces the prompt on purpose: the next request starts a new cache.
			this.#before = undefined;
			this.#promptChanged = false;
		}
		const message = entry.model?.[0];
		if (message?.role === "system") this.#promptChanged = true;
		if (message?.role !== "assistant" || promptOf(message.usage) === 0) return undefined;

		const now: Request = {
			at: message.timestamp,
			provider: message.provider,
			model: message.model,
			usage: message.usage,
		};
		const before = this.#before;
		const promptChanged = this.#promptChanged;
		this.#before = now;
		this.#promptChanged = false;
		return before === undefined ? undefined : rebillOf(before, now, promptChanged);
	}
}

function rebillOf(before: Request, now: Request, promptChanged: boolean): Omit<Rebill, "id"> | undefined {
	const cached = before.usage.cacheRead + before.usage.cacheWrite;
	const { input, cacheRead, cacheWrite, cost } = now.usage;
	const tokens = Math.min(cached, promptOf(now.usage)) - cacheRead;
	if (tokens < MIN_REBILLED_TOKENS || tokens < cached * MIN_REBILLED_SHARE) return undefined;
	const paid = cost.input + cost.cacheWrite;
	// A free model without a cache has nothing to pay again.
	if (paid === 0 && cacheRead + cacheWrite === 0) return undefined;
	return {
		at: now.at,
		provider: now.provider,
		model: now.model,
		tokens,
		cost: (paid * tokens) / (input + cacheWrite),
		cause: causeOf(before, now, promptChanged),
		gap: Math.max(0, now.at - before.at),
	};
}
