// The comparison: image B over image A, cut at the wipe, and a loupe under them showing the same spot of both side by
// side. Two images of different sizes are laid over each other whole, so a scaled copy compares with its original.
import { Button, SegmentedControl, Text } from "@earendil-works/elanor-react";
import { ErrorLine, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useEffect, useId, useRef, useState } from "react";
import styles from "./images.module.css";
import { type Fraction, LOUPE_ZOOMS, type LoupeZoom, loupeFrame, loupePicture, moved, within } from "./loupe.ts";
import { messages } from "./messages.ts";
import { ViewHead } from "./parts.tsx";
import { type FilesAccess, type ImageFile, type Loaded, usePicture } from "./picture-load.ts";

type Side = { readonly file: ImageFile; readonly picture: Loaded };

export function Compare({
	files,
	pair,
	onBack,
}: {
	readonly files: FilesAccess;
	readonly pair: readonly [ImageFile, ImageFile];
	readonly onBack: () => void;
}) {
	const { t } = useMessages(messages);
	const [swapped, setSwapped] = useState(false);
	const pictures = [usePicture(files, pair[0], "whole"), usePicture(files, pair[1], "whole")] as const;
	const sides = pair.map((file, at) => ({ file, picture: pictures[at]! }));
	const failed = sides.find((side) => side.picture.kind === "failed");
	const [first, second] = swapped ? [sides[1]!, sides[0]!] : [sides[0]!, sides[1]!];
	return (
		<div className={styles.view} data-images-view="compare">
			<ViewHead onBack={onBack}>
				<div className={styles.headEnd}>
					<Button
						data-images-swap=""
						density="compact"
						hierarchy="tertiary"
						onClick={() => setSwapped((now) => !now)}
					>
						{t("swap")}
					</Button>
				</div>
			</ViewHead>
			{failed !== undefined ? (
				<ErrorLine text={t("imageFailed", failed.file.name)} />
			) : first.picture.kind === "ready" && second.picture.kind === "ready" ? (
				<Compared
					first={{ file: first.file, picture: first.picture }}
					second={{ file: second.file, picture: second.picture }}
				/>
			) : (
				<Text className={styles.note}>{t("loading")}</Text>
			)}
		</div>
	);
}

function Compared({ first, second }: { readonly first: Side; readonly second: Side }) {
	const { t } = useMessages(messages);
	const [wipe, setWipe] = useState(50);
	const [spot, setSpot] = useState<Fraction>({ x: 0.5, y: 0.5 });
	const [zoom, setZoom] = useState<LoupeZoom>(2);
	const wipeId = useId();
	const [lenses, side] = useLensSide();
	const { width, height } = first.picture;
	const point = (event: PointerEvent<HTMLElement>) => {
		// A finger moves the loupe while it is down, a mouse as it passes.
		if (event.pointerType !== "mouse" && event.buttons === 0) return;
		const box = event.currentTarget.getBoundingClientRect();
		setSpot({
			x: within((event.clientX - box.left) / box.width),
			y: within((event.clientY - box.top) / box.height),
		});
	};
	const key = (event: KeyboardEvent) => {
		const next = moved(spot, event.key, event.shiftKey ? 0.1 : 0.02);
		if (next === undefined) return;
		event.preventDefault();
		setSpot(next);
	};
	const frame = loupeFrame(first.picture, spot, zoom, side);
	return (
		<div className={styles.viewBody}>
			<div className={styles.stageBox}>
				<div
					aria-label={t("stage", second.file.name, first.file.name)}
					className={styles.stage}
					data-images-stage=""
					onKeyDown={key}
					onPointerDown={point}
					onPointerMove={point}
					role="img"
					style={{ "--ratio": width / height, "--wipe": `${wipe}%` } as CSSProperties}
					// biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys move the loupe over it.
					tabIndex={0}
				>
					<img alt="" className={styles.layer} draggable={false} src={first.picture.url} />
					<img alt="" className={`${styles.layer} ${styles.over}`} draggable={false} src={second.picture.url} />
					<span aria-hidden="true" className={styles.wipeLine} />
					<span
						aria-hidden="true"
						className={styles.loupeFrame}
						style={{
							insetInlineStart: `${frame.left * 100}%`,
							insetBlockStart: `${frame.top * 100}%`,
							inlineSize: `${frame.width * 100}%`,
							blockSize: `${frame.height * 100}%`,
						}}
					/>
					<span aria-hidden="true" className={`${styles.mark} ${styles.markFirst}`}>
						{t("second")}
					</span>
					<span aria-hidden="true" className={`${styles.mark} ${styles.markSecond}`}>
						{t("first")}
					</span>
				</div>
			</div>
			<label className={styles.srOnly} htmlFor={wipeId}>
				{t("wipe")}
			</label>
			<input
				className={styles.range}
				data-images-wipe=""
				id={wipeId}
				max={100}
				min={0}
				onChange={(event) => setWipe(event.currentTarget.valueAsNumber)}
				type="range"
				value={wipe}
			/>
			<div className={styles.controls}>
				<SegmentedControl.Root<`${LoupeZoom}`>
					aria-label={t("zoom")}
					density="compact"
					onValueChange={([next]) => {
						const found = LOUPE_ZOOMS.find((one) => `${one}` === next);
						if (found !== undefined) setZoom(found);
					}}
					value={[`${zoom}`]}
				>
					{LOUPE_ZOOMS.map((one) => (
						<SegmentedControl.Item data-images-zoom={one} key={one} value={`${one}`}>
							{t("zoomTimes", one)}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
			</div>
			<div className={styles.loupes} ref={lenses}>
				<Loupe label={t("first")} side={first} spot={spot} width={width} zoom={zoom} />
				<Loupe label={t("second")} side={second} spot={spot} width={width} zoom={zoom} />
			</div>
		</div>
	);
}

/** One image's part of the loupe: the spot at `zoom` times the first image's pixels, `width` wide. */
function Loupe({
	label,
	side: { file, picture },
	spot,
	width,
	zoom,
}: {
	readonly label: string;
	readonly side: Side;
	readonly spot: Fraction;
	readonly width: number;
	readonly zoom: LoupeZoom;
}) {
	const { t } = useMessages(messages);
	const { left, top, ...size } = loupePicture(picture, spot, width, zoom);
	return (
		<figure className={styles.loupe}>
			<div className={styles.lens} data-images-lens={label}>
				<img
					alt={t("loupeOf", file.name)}
					draggable={false}
					src={picture.url}
					style={{ ...size, transform: `translate(${left}px, ${top}px)` }}
				/>
			</div>
			<figcaption className={styles.caption}>
				<span className={styles.captionMark}>{label}</span>
				<span className={styles.captionName} title={file.name}>
					{file.name}
				</span>
				<span className={styles.captionSize}>{t("size", picture.width, picture.height)}</span>
			</figcaption>
		</figure>
	);
}

/** How wide a lens is drawn, measured on the first one in the row the ref names: the frame on the stage shows as much. */
function useLensSide() {
	const row = useRef<HTMLDivElement>(null);
	const [side, setSide] = useState(200);
	useEffect(() => {
		const lens = row.current!.querySelector("[data-images-lens]")!;
		const watched = new ResizeObserver(() => setSide(lens.clientWidth || 200));
		watched.observe(lens);
		return () => watched.disconnect();
	}, []);
	return [row, side] as const;
}
