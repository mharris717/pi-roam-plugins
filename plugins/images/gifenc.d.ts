// The part of `gifenc` (which ships no types) that the GIF encoder uses.
declare module "gifenc/dist/gifenc.esm.js" {
	export type Palette = number[][];
	export type PaletteFormat = "rgb565" | "rgb444" | "rgba4444";
	export function quantize(
		rgba: Uint8Array | Uint8ClampedArray,
		maxColors: number,
		options?: { format?: PaletteFormat; oneBitAlpha?: boolean | number },
	): Palette;
	export function applyPalette(
		rgba: Uint8Array | Uint8ClampedArray,
		palette: Palette,
		format?: PaletteFormat,
	): Uint8Array;
	export function GIFEncoder(): {
		writeFrame(
			index: Uint8Array,
			width: number,
			height: number,
			options: {
				palette: Palette;
				delay?: number;
				repeat?: number;
				transparent?: boolean;
				transparentIndex?: number;
				dispose?: number;
			},
		): void;
		finish(): void;
		bytes(): Uint8Array;
	};
}
