// When the nightly Dream is due, on the server's clock. Pure.

/** How long after its time a missed nightly Dream still runs (the server was off): not in the middle of the day. */
const CATCH_UP_MS = 4 * 60 * 60 * 1000;

/** The time `minutes` after midnight on the day `days` after that of `now`. Built from the parts, so a clock change moves no slot. */
function slotOn(now: Date, days: number, minutes: number): number {
	return new Date(
		now.getFullYear(),
		now.getMonth(),
		now.getDate() + days,
		Math.floor(minutes / 60),
		minutes % 60,
	).getTime();
}

/**
 * The slot that is due at `now`: the newest one at or before it, if it came after `since` (nightly turned on, or the slot
 * last run) and is recent enough; none otherwise.
 */
export function dueSlot(now: Date, minutes: number, since: number): number | undefined {
	const today = slotOn(now, 0, minutes);
	const slot = today <= now.getTime() ? today : slotOn(now, -1, minutes);
	return slot > since && now.getTime() - slot < CATCH_UP_MS ? slot : undefined;
}

/** The next slot after `now`. */
export function nextSlot(now: Date, minutes: number): number {
	const today = slotOn(now, 0, minutes);
	return today > now.getTime() ? today : slotOn(now, 1, minutes);
}
