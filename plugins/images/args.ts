// What the image tools take and answer.
import { arr, bool, int, lit, num, obj, oneOf, opt, type Static, str, tuple, union } from "@earendil-works/pi-roam/v1";
import { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { CHANNELS } from "./adjust.ts";
import { MAX_FRAMES, MAX_SIDE, OUTPUT_FORMATS } from "./limits.ts";
import { GRAVITIES } from "./text.ts";

const PathText = str({ min: 1, max: 4096 });
const Side = int({ min: 1, max: MAX_SIDE });
const Color = str({ min: 1, max: 20 });
const Place = int({ min: -MAX_SIDE, max: MAX_SIDE });
const Border = int({ min: 0, max: MAX_SIDE });
const Tolerance = int({ min: 0, max: 255 });
const Gravity = oneOf(...GRAVITIES);
const Factor = num({ min: 0, max: 100 });

/** One step, by its `op`. */
export const Step = union([
	obj({
		op: lit("resize"),
		width: opt(Side),
		height: opt(Side),
		fit: opt(oneOf("inside", "outside", "cover", "contain", "fill")),
		background: opt(Color),
		enlarge: opt(bool()),
	}),
	obj({
		op: lit("crop"),
		x: Border,
		y: Border,
		width: Side,
		height: Side,
	}),
	obj({ op: lit("trim"), tolerance: opt(Tolerance) }),
	obj({
		op: lit("extend"),
		top: opt(Border),
		right: opt(Border),
		bottom: opt(Border),
		left: opt(Border),
		background: opt(Color),
	}),
	obj({ op: lit("rotate"), degrees: num({ min: -360, max: 360 }), background: opt(Color) }),
	obj({ op: lit("flip"), axis: oneOf("horizontal", "vertical") }),
	obj({ op: lit("affine"), matrix: tuple([num(), num(), num(), num()]), background: opt(Color) }),
	obj({
		op: lit("composite"),
		image: PathText,
		gravity: opt(Gravity),
		x: opt(Place),
		y: opt(Place),
		width: opt(Side),
		height: opt(Side),
		opacity: opt(num({ min: 0, max: 1 })),
	}),
	obj({
		op: lit("text"),
		text: str({ min: 1, max: 2000 }),
		size: opt(int({ min: 4, max: 2000 })),
		color: opt(Color),
		outline: opt(Color),
		bold: opt(bool()),
		gravity: opt(Gravity),
		margin: opt(Border),
	}),
	obj({ op: lit("mask"), mask: PathText, invert: opt(bool()) }),
	obj({ op: lit("flatten"), background: opt(Color) }),
	obj({ op: lit("clear"), color: opt(Color), tolerance: opt(Tolerance) }),
	obj({ op: lit("channel"), channel: oneOf(...CHANNELS) }),
	obj({
		op: lit("adjust"),
		brightness: opt(Factor),
		contrast: opt(Factor),
		saturation: opt(Factor),
		hue: opt(num({ min: -360, max: 360 })),
		gamma: opt(num({ min: 0.1, max: 10 })),
	}),
	obj({ op: lit("greyscale") }),
	obj({ op: lit("negate") }),
	obj({ op: lit("normalize") }),
	obj({ op: lit("tint"), color: Color }),
	obj({ op: lit("threshold"), value: opt(Tolerance) }),
	obj({ op: lit("clahe"), tiles: opt(int({ min: 2, max: 64 })) }),
	obj({ op: lit("blur"), sigma: opt(num({ min: 0.1, max: 200 })) }),
	obj({ op: lit("sharpen"), sigma: opt(num({ min: 0.1, max: 20 })) }),
	obj({ op: lit("median"), radius: opt(int({ min: 1, max: 20 })) }),
]);
export type Step = Static<typeof Step>;

const Delay = int({ min: 10, max: 60_000 });
const Cells = int({ min: 1, max: MAX_FRAMES });

/** What `process` takes. */
export const ProcessArgs = obj({
	input: union([PathText, arr(PathText, { min: 1, max: MAX_FRAMES })]),
	output: opt(PathText),
	overwrite: opt(bool()),
	format: opt(oneOf(...OUTPUT_FORMATS)),
	steps: opt(arr(Step, { max: 50 })),
	quality: opt(int({ min: 1, max: 100 })),
	background: opt(Color),
	svg: opt(obj({ width: opt(Side), height: opt(Side) })),
	sheet: opt(obj({ columns: opt(Cells), rows: opt(Cells), count: opt(Cells) })),
	frame: opt(int({ min: 0, max: MAX_FRAMES - 1 })),
	delay: opt(union([Delay, arr(Delay, { min: 1, max: MAX_FRAMES })])),
	loop: opt(int({ min: 0, max: 1000 })),
});
export type ProcessArgs = Static<typeof ProcessArgs>;

/** What `process` answers: the file written (`paths` when each frame has one), or the input's facts without `output`. */
export const Processed = obj({
	path: opt(str()),
	paths: opt(arr(str())),
	format: oneOf(...OUTPUT_FORMATS, "svg"),
	width: int(),
	height: int(),
	frames: int(),
	/** How long an animation plays once, in milliseconds. */
	duration: opt(int()),
	/** Whether any pixel is not opaque. */
	alpha: bool(),
	bytes: int(),
});
export type Processed = Static<typeof Processed>;

/** What `inpaint` takes. */
export const InpaintArgs = obj({
	provider: ProviderId,
	model: ModelId,
	image: PathText,
	mask: PathText,
	prompt: str({ min: 1, max: 20_000 }),
	output: PathText,
	overwrite: opt(bool()),
	format: opt(oneOf(...OUTPUT_FORMATS)),
	quality: opt(int({ min: 1, max: 100 })),
	padding: opt(int({ min: 0, max: MAX_SIDE })),
	feather: opt(int({ min: 0, max: 256 })),
	size: opt(str({ max: 20 })),
});

/** What `inpaint` answers: the file written and the region the model made; or why the model made none. */
export const Inpainted = obj({
	stopReason: oneOf("stop", "error", "aborted"),
	errorMessage: opt(str()),
	path: opt(str()),
	width: opt(int()),
	height: opt(int()),
	bytes: opt(int()),
	region: opt(obj({ x: int(), y: int(), width: int(), height: int() })),
});
export type InpaintArgs = Static<typeof InpaintArgs>;
export type Inpainted = Static<typeof Inpainted>;
