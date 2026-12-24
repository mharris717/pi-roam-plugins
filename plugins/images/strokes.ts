// The mask a person paints, as what they did: strokes, boxes, inversions and clears, in the picture's own pixels, so undo is
// one step back and the mask is drawn again from the start at any size. Painted is opaque, unpainted transparent; what
// draws them is the canvas's 2D context, or anything with these few members.

/** A point in the mask's pixels. */
export type Point = { readonly x: number; readonly y: number };

/** One thing done to the mask. */
export type MaskAct =
	| { readonly kind: "stroke"; readonly erase: boolean; readonly radius: number; readonly points: readonly Point[] }
	| { readonly kind: "box"; readonly from: Point; readonly to: Point }
	| { readonly kind: "invert" }
	| { readonly kind: "clear" };

/** What was done and what was undone, the newest last. */
export type MaskHistory = { readonly done: readonly MaskAct[]; readonly undone: readonly MaskAct[] };

export const NO_MASK: MaskHistory = { done: [], undone: [] };

/** `history` with `act` done: what was undone is gone. */
export function did(history: MaskHistory, act: MaskAct): MaskHistory {
	return { done: [...history.done, act], undone: [] };
}

/** One step back; the same history when there is none. */
export function undone(history: MaskHistory): MaskHistory {
	const last = history.done.at(-1);
	return last === undefined ? history : { done: history.done.slice(0, -1), undone: [...history.undone, last] };
}

/** One step forward again; the same history when there is none. */
export function redone(history: MaskHistory): MaskHistory {
	const last = history.undone.at(-1);
	return last === undefined ? history : { done: [...history.done, last], undone: history.undone.slice(0, -1) };
}

/** What drawing a mask needs of a canvas's 2D context. */
export type MaskContext = Pick<
	CanvasRenderingContext2D,
	| "arc"
	| "beginPath"
	| "clearRect"
	| "fill"
	| "fillRect"
	| "fillStyle"
	| "globalCompositeOperation"
	| "lineCap"
	| "lineJoin"
	| "lineTo"
	| "lineWidth"
	| "moveTo"
	| "stroke"
	| "strokeStyle"
>;

/** Draws `acts` on an empty `width` by `height` mask, painted parts in `color`. */
export function drawMask(
	to: MaskContext,
	acts: readonly MaskAct[],
	{ width, height }: { readonly width: number; readonly height: number },
	color: string,
): void {
	to.globalCompositeOperation = "source-over";
	to.clearRect(0, 0, width, height);
	// What came before the last clear shows nowhere.
	const from = acts.findLastIndex((act) => act.kind === "clear") + 1;
	for (const act of acts.slice(from)) {
		if (act.kind === "stroke") drawStroke(to, act, color);
		else if (act.kind === "box") {
			to.globalCompositeOperation = "source-over";
			to.fillStyle = color;
			const { x, y, width: wide, height: high } = boxBetween(act.from, act.to);
			to.fillRect(x, y, wide, high);
		} else if (act.kind === "invert") {
			// Colour exactly where the mask had none.
			to.globalCompositeOperation = "source-out";
			to.fillStyle = color;
			to.fillRect(0, 0, width, height);
		}
	}
	to.globalCompositeOperation = "source-over";
}

/** Draws one stroke: a round brush along its points, a single point a dot. */
export function drawStroke(
	to: MaskContext,
	{ erase, radius, points }: Extract<MaskAct, { kind: "stroke" }>,
	color: string,
): void {
	const [first, ...rest] = points;
	if (first === undefined) return;
	to.globalCompositeOperation = erase ? "destination-out" : "source-over";
	to.beginPath();
	if (rest.length === 0) {
		to.fillStyle = color;
		to.arc(first.x, first.y, radius, 0, Math.PI * 2);
		to.fill();
		return;
	}
	to.strokeStyle = color;
	to.lineWidth = radius * 2;
	to.lineCap = "round";
	to.lineJoin = "round";
	to.moveTo(first.x, first.y);
	for (const point of rest) to.lineTo(point.x, point.y);
	to.stroke();
}

/** The rectangle two opposite corners span, whichever way it was dragged. */
export function boxBetween(from: Point, to: Point) {
	return {
		x: Math.min(from.x, to.x),
		y: Math.min(from.y, to.y),
		width: Math.abs(to.x - from.x),
		height: Math.abs(to.y - from.y),
	};
}

/** Whether `acts` may leave something painted: false when nothing was painted since the last clear. */
export function mayMark(acts: readonly MaskAct[]): boolean {
	const from = acts.findLastIndex((act) => act.kind === "clear") + 1;
	return acts
		.slice(from)
		.some((act) => act.kind === "invert" || act.kind === "box" || (act.kind === "stroke" && !act.erase));
}

/** The longest side a mask is painted at: past it the brush's edge gains nothing, and phones refuse the canvas. */
export const MASK_SIDE = 2048;

/** The mask's size for a `width` by `height` picture: its own, or its shape at `MASK_SIDE`. */
export function maskSize(width: number, height: number): { readonly width: number; readonly height: number } {
	const scale = Math.min(1, MASK_SIDE / Math.max(width, height));
	return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
