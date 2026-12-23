// The PowerPoint viewer: a deck's slides below each other, each drawn to the pane's width once it comes near the
// screen, its speaker notes under it.

import { Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { FileViewer, FileViewerProps } from "@earendil-works/pi-roam/v1/web/files";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { Blocks, type Sizing, TableView } from "./blocks.tsx";
import { extensionsOf } from "./formats.ts";
import { messages } from "./messages.ts";
import { keyed } from "./model.ts";
import styles from "./office.module.css";
import type { PackageFile, Picture } from "./package-file.ts";
import { officePlugin } from "./plugin.ts";
import { type Deck, type Fill, type Outline, openDeck, type Shape, type Slide } from "./pptx.ts";
import { useDocument, usePicture } from "./viewer-load.ts";

export const DECK_VIEWER: FileViewer = {
	viewer: officePlugin.id("deck"),
	title: messages.message("viewerDeck"),
	extensions: extensionsOf("pptx"),
	holds: "bytes",
	component: DeckViewer,
};

function DeckViewer(props: FileViewerProps) {
	const { t } = useMessages(messages);
	const open = useDocument(props, openDeck);
	if (open === undefined) return null;
	const { file, value: deck } = open;
	if (deck.count === 0) return <Text>{t("empty")}</Text>;
	return (
		<div className={styles.deck} data-office-deck="">
			{Array.from({ length: deck.count }, (_, at) => at + 1).map((number) => (
				<SlideItem deck={deck} file={file} key={number} number={number} />
			))}
		</div>
	);
}

function SlideItem({
	file,
	deck,
	number,
}: {
	readonly file: PackageFile;
	readonly deck: Deck;
	readonly number: number;
}) {
	const { t } = useMessages(messages);
	const place = useRef<HTMLElement>(null);
	const near = useNear(place);
	const slide = useMemo((): Slide | "failed" | undefined => {
		if (!near) return undefined;
		try {
			return deck.slide(number);
		} catch {
			return "failed";
		}
	}, [near, deck, number]);
	const read = typeof slide === "object" ? slide : undefined;
	return (
		<section className={styles.slideItem} data-office-slide={number} ref={place}>
			<Text className={styles.slideNumber}>{t(read?.hidden ? "slideHidden" : "slide", number, deck.count)}</Text>
			<div
				className={styles.slide}
				style={
					{
						aspectRatio: `${deck.width} / ${deck.height}`,
						"--office-point": `calc(100cqi / ${deck.width})`,
					} as CSSProperties
				}
			>
				{slide === "failed" ? <p role="alert">{t("slideFailed")}</p> : null}
				{read === undefined ? null : (
					<>
						<FillView file={file} fill={read.background} />
						{keyed([...read.behind, ...read.shapes]).map(({ key, item: shape }) => (
							<ShapeView file={file} key={key} shape={shape} />
						))}
					</>
				)}
			</div>
			{read?.notes === undefined ? null : (
				<details className={styles.speakerNotes}>
					<summary>{t("speakerNotes")}</summary>
					{read.notes}
				</details>
			)}
		</section>
	);
}

/** Whether `place` has come within a screen of the window; it stays so. */
function useNear(place: { readonly current: HTMLElement | null }): boolean {
	const [near, setNear] = useState(false);
	useEffect(() => {
		if (near || place.current === null) return;
		if (typeof IntersectionObserver === "undefined") return setNear(true);
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some(({ isIntersecting }) => isIntersecting)) setNear(true);
			},
			{ rootMargin: "100%" },
		);
		observer.observe(place.current);
		return () => observer.disconnect();
	}, [near, place]);
	return near;
}

/** A length of `points` on a slide drawn at any width. */
const scaled: Sizing = (points) => `calc(${points} * var(--office-point))`;

function ShapeView({ file, shape }: { readonly file: PackageFile; readonly shape: Shape }) {
	const { box, content, fill, outline, round } = shape;
	const place: CSSProperties = {
		insetInlineStart: scaled(box.x),
		insetBlockStart: scaled(box.y),
		inlineSize: scaled(box.width),
		blockSize: scaled(box.height),
		...(box.turn === undefined ? {} : { rotate: `${box.turn}deg` }),
	};
	if (content.kind === "line") return <LineView outline={outline} place={place} rising={content.rising} />;
	const frame: CSSProperties = {
		...place,
		...(outline === undefined ? {} : { border: `${scaled(outline.width)} solid ${outline.color}` }),
		...(round === undefined
			? {}
			: { borderRadius: round === "full" ? "50%" : scaled(Math.min(box.width, box.height) * 0.167) }),
	};
	return (
		<div className={styles.shape} style={frame}>
			<FillView file={file} fill={fill} />
			{content.kind === "picture" ? <SlidePicture alt={content.alt} file={file} picture={content.picture} /> : null}
			{content.kind === "table" ? <TableView file={file} size={box} sizing={scaled} table={content.table} /> : null}
			{content.kind === "text" ? (
				<div
					className={styles.shapeText}
					data-oval={round === "full" ? "" : undefined}
					style={{ justifyContent: content.anchor, ...(content.nowrap ? { whiteSpace: "pre" } : {}) }}
				>
					<Blocks blocks={content.paragraphs} file={file} sizing={scaled} />
				</div>
			) : null}
		</div>
	);
}

function LineView({
	place,
	outline,
	rising,
}: {
	readonly place: CSSProperties;
	readonly outline: Outline | undefined;
	readonly rising: boolean;
}) {
	if (outline === undefined) return null;
	return (
		<svg aria-hidden="true" className={styles.line} preserveAspectRatio="none" style={place} viewBox="0 0 1 1">
			<line
				stroke={outline.color}
				style={{ strokeWidth: scaled(outline.width) }}
				vectorEffect="non-scaling-stroke"
				x1="0"
				x2="1"
				y1={rising ? "1" : "0"}
				y2={rising ? "0" : "1"}
			/>
		</svg>
	);
}

/** What fills a shape or a slide, behind what it holds. */
function FillView({ file, fill }: { readonly file: PackageFile; readonly fill: Fill | undefined }) {
	const url = usePicture(file, fill?.kind === "picture" ? fill.picture : undefined);
	if (fill === undefined) return null;
	if (fill.kind === "picture")
		return url === undefined ? null : <img alt="" className={styles.fillPicture} src={url} />;
	const stops = fill.kind === "gradient" ? fill.stops.map(({ at, color }) => `${color} ${at}%`).join(", ") : "";
	const background = fill.kind === "color" ? fill.color : `linear-gradient(${fill.angle}deg, ${stops})`;
	return <div className={styles.fill} style={{ background }} />;
}

function SlidePicture({
	file,
	picture,
	alt,
}: {
	readonly file: PackageFile;
	readonly picture: Picture;
	readonly alt: string | undefined;
}) {
	const { t } = useMessages(messages);
	const url = usePicture(file, picture);
	if (picture.type === undefined)
		return <span className={styles.missingPicture}>{alt ?? t("pictureUnsupported")}</span>;
	return url === undefined ? null : <img alt={alt ?? t("picture")} className={styles.fillPicture} src={url} />;
}
