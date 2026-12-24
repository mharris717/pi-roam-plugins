// What the image tools read and write, and how much of it. No imports: the tools and the image thread share it.

/** The formats an image is written in. */
export const OUTPUT_FORMATS = ["png", "jpeg", "webp", "gif", "avif"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];
/** The formats an image is read from. */
export type InputFormat = OutputFormat | "svg";

/** The largest file read. */
export const MAX_BYTES = 64 * 1024 * 1024;
/** The most pixels a picture has, over all its frames (a 50 megapixel photo; 200 MB decoded). */
export const MAX_PIXELS = 50_000_000;
/** The longest side of a picture. */
export const MAX_SIDE = 16_384;
/** The most frames an animation has. */
export const MAX_FRAMES = 500;
/** The most bytes a call's files have together. */
export const MAX_TOTAL_BYTES = 256 * 1024 * 1024;
/** How long a call may compute, in milliseconds: a small SVG can ask for hours of filters. */
export const MAX_WORK_MS = 120_000;
/** How many calls compute at once in a session; the next waits. */
export const MAX_THREADS = 2;
