// The loupe's arithmetic: a spot as a share of the picture's width and height, so two pictures of different sizes show
// the same place, and the part of the picture a lens shows.

/** A place on a picture: 0 to 1 from its left and from its top. */
export type Fraction = { readonly x: number; readonly y: number };

/** How many screen pixels the loupe shows a pixel of the first picture with, along a side. */
export const LOUPE_ZOOMS = [1, 2, 4, 8] as const;
export type LoupeZoom = (typeof LOUPE_ZOOMS)[number];

export const within = (value: number) => Math.min(1, Math.max(0, value));

type Size = { readonly width: number; readonly height: number };

/** The part of the first picture a square lens `side` wide shows, as shares of its sides; near an edge it reaches over. */
export function loupeFrame({ width, height }: Size, spot: Fraction, zoom: LoupeZoom, side: number) {
	const w = side / zoom / width;
	const h = side / zoom / height;
	return { left: spot.x - w / 2, top: spot.y - h / 2, width: w, height: h };
}

/** A picture in a lens: as wide as the first one's `width` at `zoom`, moved so `spot` is at its origin, the lens's middle. */
export function loupePicture(picture: Size, spot: Fraction, width: number, zoom: LoupeZoom) {
	const w = width * zoom;
	const h = (w * picture.height) / picture.width;
	return { width: w, height: h, left: -spot.x * w, top: -spot.y * h };
}

/** `spot` moved by `step` for an arrow key; `undefined` for any other key. */
export function moved(spot: Fraction, key: string, step: number): Fraction | undefined {
	switch (key) {
		case "ArrowLeft":
			return { ...spot, x: within(spot.x - step) };
		case "ArrowRight":
			return { ...spot, x: within(spot.x + step) };
		case "ArrowUp":
			return { ...spot, y: within(spot.y - step) };
		case "ArrowDown":
			return { ...spot, y: within(spot.y + step) };
		default:
			return undefined;
	}
}
