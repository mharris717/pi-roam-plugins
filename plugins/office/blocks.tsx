// Paragraphs and tables as a document's pages and a deck's slides both show them, on paper: their own colours, on white
// in either colour scheme.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, createElement, type ReactNode } from "react";
import { ChartView } from "./chart-view.tsx";
import { messages } from "./messages.ts";
import { type Block, keyed, type Paragraph, type PlacedPicture, type Run, type Table } from "./model.ts";
import styles from "./office.module.css";
import type { PackageFile } from "./package-file.ts";
import { usePicture } from "./viewer-load.ts";

/** How a text size in points shows: a document's as it is, a slide's by the slide's width. */
export type Sizing = (points: number) => string;

/** `blocks` in order. */
export function Blocks({
	file,
	blocks,
	sizing,
}: {
	readonly file: PackageFile;
	readonly blocks: readonly Block[];
	readonly sizing: Sizing;
}) {
	return keyed(blocks).map(({ key, item: block }) => {
		if (block.kind === "page-break") return <hr className={styles.pageBreak} key={key} />;
		if (block.kind === "table") return <TableView file={file} key={key} sizing={sizing} table={block} />;
		return <ParagraphView file={file} key={key} paragraph={block} sizing={sizing} />;
	});
}

function ParagraphView({
	file,
	paragraph: { runs, heading, list, align },
	sizing,
}: {
	readonly file: PackageFile;
	readonly paragraph: Paragraph;
	readonly sizing: Sizing;
}) {
	const words = keyed(runs).map(({ key, item: run }) => <RunView file={file} key={key} run={run} sizing={sizing} />);
	// An empty paragraph keeps its line.
	const content: ReactNode = words.length === 0 ? <br /> : words;
	const style: CSSProperties = {
		...(align === undefined ? {} : { textAlign: align }),
		...(list === undefined ? {} : { marginInlineStart: `${list.level * 1.5}em` }),
	};
	const marked =
		list === undefined ? (
			content
		) : (
			<span className={styles.listItem}>
				<span className={styles.marker} style={markerStyle(runs[0], sizing)}>
					{list.marker}
				</span>
				<span className={styles.listText}>{content}</span>
			</span>
		);
	return createElement(heading === undefined ? "p" : `h${heading}`, { className: styles.paragraph, style }, marked);
}

/** A marker looks as the text it stands before. */
function markerStyle(first: Run | undefined, sizing: Sizing): CSSProperties {
	return {
		...(first?.size === undefined ? {} : { fontSize: sizing(first.size) }),
		...(first?.color === undefined ? {} : { color: first.color }),
	};
}

function RunView({ file, run, sizing }: { readonly file: PackageFile; readonly run: Run; readonly sizing: Sizing }) {
	if (run.picture !== undefined) return <PictureView file={file} picture={run.picture} />;
	if (run.note !== undefined) return <sup>{run.note}</sup>;
	const lines = [run.underline ? "underline" : "", run.strike ? "line-through" : ""].filter(Boolean).join(" ");
	const style: CSSProperties = {
		...(run.bold === undefined ? {} : { fontWeight: run.bold ? 700 : 400 }),
		...(run.italic === undefined ? {} : { fontStyle: run.italic ? "italic" : "normal" }),
		...(lines === "" ? {} : { textDecorationLine: lines }),
		...(run.color === undefined ? {} : { color: run.color }),
		...(run.highlight === undefined ? {} : { backgroundColor: run.highlight }),
		...(run.size === undefined ? {} : { fontSize: sizing(run.size) }),
	};
	const text =
		run.link === undefined ? (
			<span style={style}>{run.text}</span>
		) : (
			<a className={styles.link} href={run.link} rel="noopener noreferrer" style={style} target="_blank">
				{run.text}
			</a>
		);
	if (run.position === "super") return <sup>{text}</sup>;
	return run.position === "sub" ? <sub>{text}</sub> : text;
}

function PictureView({ file, picture }: { readonly file: PackageFile; readonly picture: PlacedPicture }) {
	const { t } = useMessages(messages);
	const url = usePicture(file, picture);
	const { alt, width, height } = picture;
	const size: CSSProperties = {
		...(width === undefined ? {} : { inlineSize: `${width}px` }),
		...(width === undefined || height === undefined ? {} : { aspectRatio: `${width} / ${height}` }),
	};
	if (picture.type === undefined)
		return (
			<span className={styles.missingPicture} style={size}>
				{alt ?? t("pictureUnsupported")}
			</span>
		);
	return url === undefined ? null : (
		<img alt={alt ?? t("picture")} className={styles.picture} src={url} style={size} />
	);
}

/** How large a chart is drawn where its place says nothing, in points. */
const CHART_SIZE = { width: 460, height: 270 };

/** `table` with its spans; a chart drawn at `size`, its data kept for who reads by ear. */
export function TableView({
	file,
	table: { rows, caption, chart },
	sizing,
	size = CHART_SIZE,
}: {
	readonly file: PackageFile;
	readonly table: Table;
	readonly sizing: Sizing;
	readonly size?: { readonly width: number; readonly height: number };
}) {
	return (
		<div className={styles.tableFrame} data-chart={chart === undefined ? undefined : ""}>
			{chart === undefined ? null : <ChartView chart={chart} label={caption ?? ""} size={size} />}
			<table className={styles.table}>
				{caption === undefined ? null : <caption>{caption}</caption>}
				<tbody>
					{keyed(rows).map(({ key, item: row }) => (
						<tr key={key}>
							{keyed(row).map(({ key: column, item: { blocks, columns, rows: spanned, fill } }) => (
								<td
									colSpan={columns}
									key={column}
									rowSpan={spanned}
									style={fill === undefined ? undefined : { backgroundColor: fill }}
								>
									<Blocks blocks={blocks} file={file} sizing={sizing} />
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
