// The spreadsheet viewer, for Excel's files and OpenDocument's: a workbook's sheets, the one chosen as a grid of its cells as Excel shows them, its first rows and
// columns first. A cell's formula is its tooltip.

import { Button, SegmentedControl, Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { FileViewer, FileViewerProps } from "@earendil-works/pi-roam/v1/web/files";
import { useMemo, useState } from "react";
import { columnName, type Range, type Sheet, type SheetCell, type SheetWindow, type Workbook } from "./cells.ts";
import { extensionsOf } from "./formats.ts";
import { messages } from "./messages.ts";
import { openOpenSheet } from "./ods.ts";
import styles from "./office.module.css";
import type { PackageFile } from "./package-file.ts";
import { officePlugin } from "./plugin.ts";
import { useDocument } from "./viewer-load.ts";
import { openWorkbook } from "./xlsx.ts";

export const SHEET_VIEWER: FileViewer = {
	viewer: officePlugin.id("sheet"),
	title: messages.message("viewerSheet"),
	extensions: extensionsOf("xlsx", "ods"),
	holds: "bytes",
	component: SheetViewer,
};

/** How many rows and columns show first, and how many more each press adds. */
const ROWS = 200;
const COLUMNS = 50;

function openSheets(file: PackageFile): Workbook {
	return file.format === "ods" ? openOpenSheet(file) : openWorkbook(file);
}

function SheetViewer(props: FileViewerProps) {
	const { t } = useMessages(messages);
	const open = useDocument(props, openSheets);
	const [chosen, setChosen] = useState<Pick<Sheet, "name" | "part">>();
	if (open === undefined) return null;
	const { sheets } = open.value;
	// By name first: a file written again may number its parts anew.
	const sheet =
		sheets.find(({ name }) => name === chosen?.name) ??
		sheets.find(({ part }) => part === chosen?.part) ??
		sheets.find(({ hidden }) => !hidden) ??
		sheets[0];
	if (sheet === undefined) return <Text>{t("noSheets")}</Text>;
	// The sheet shown at first is the person's too: one put before it later doesn't take its place.
	if (chosen === undefined) setChosen(sheet);
	return (
		<div className={styles.workbook} data-office-workbook="">
			{sheets.length < 2 ? null : (
				<div className={styles.sheets}>
					<SegmentedControl.Root<string>
						aria-label={t("sheets")}
						density="compact"
						onValueChange={([part]) => {
							// A press on the pressed one leaves it chosen.
							if (part !== undefined) setChosen(sheets.find((one) => one.part === part));
						}}
						value={[sheet.part]}
					>
						{sheets.map(({ name, hidden, part }) => (
							<SegmentedControl.Item data-office-sheet={name} key={part} value={part}>
								{hidden ? t("hiddenSheet", name) : name}
							</SegmentedControl.Item>
						))}
					</SegmentedControl.Root>
				</div>
			)}
			<SheetView key={sheet.name} sheet={sheet} workbook={open.value} />
		</div>
	);
}

function SheetView({ workbook, sheet }: { readonly workbook: Workbook; readonly sheet: Sheet }) {
	const { t } = useMessages(messages);
	const [rows, setRows] = useState(ROWS);
	const [columns, setColumns] = useState(COLUMNS);
	const read = useMemo((): SheetWindow | undefined => {
		try {
			return workbook.read(sheet, { bottom: rows - 1, right: columns - 1 });
		} catch {
			return undefined;
		}
	}, [workbook, sheet, rows, columns]);
	if (read === undefined) return <Text role="alert">{t("failedDamaged")}</Text>;
	const { used } = read;
	if (used === undefined) return <Text>{t("emptySheet")}</Text>;
	const [bottom, right] = [Math.min(rows - 1, used.bottom), Math.min(columns - 1, used.right)];
	return (
		<>
			<Grid bottom={bottom} read={read} right={right} />
			{bottom === used.bottom && right === used.right ? null : (
				<div className={styles.more}>
					{bottom < used.bottom ? (
						<Button data-office-more-rows="" hierarchy="secondary" onClick={() => setRows(rows + ROWS)}>
							{t("moreRows")}
						</Button>
					) : null}
					{right < used.right ? (
						<Button
							data-office-more-columns=""
							hierarchy="secondary"
							onClick={() => setColumns(columns + COLUMNS)}
						>
							{t("moreColumns")}
						</Button>
					) : null}
				</div>
			)}
		</>
	);
}

/** The sheet from its first cell to row `bottom` and column `right`, under the columns' letters, beside the rows' numbers. */
function Grid({
	read,
	bottom,
	right,
}: {
	readonly read: SheetWindow;
	readonly bottom: number;
	readonly right: number;
}) {
	const cells = new Map(
		read.rows.map(({ row, cells: own }) => [row, new Map(own.map((cell) => [cell.column, cell]))]),
	);
	const { starts, covered } = mergedIn(read.merges, bottom, right);
	const columns = Array.from({ length: right + 1 }, (_, at) => at);
	const rows = Array.from({ length: bottom + 1 }, (_, at) => at);
	return (
		<div className={styles.gridFrame}>
			<table className={styles.grid}>
				<colgroup>
					<col className={styles.rowNumbers} />
					{columns.map((column) => (
						<col key={column} style={{ inlineSize: `${Math.min(60, read.widths.get(column) ?? 10) + 1}ch` }} />
					))}
				</colgroup>
				<thead>
					<tr>
						<td />
						{columns.map((column) => (
							<th key={column} scope="col">
								{columnName(column)}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map((row) => (
						<tr key={row}>
							<th scope="row">{row + 1}</th>
							{columns.map((column) => {
								const place = `${row} ${column}`;
								if (covered.has(place)) return null;
								const merge = starts.get(place);
								return (
									<GridCell
										cell={cells.get(row)?.get(column)}
										columns={merge === undefined ? undefined : Math.min(merge.right, right) - column + 1}
										key={column}
										rows={merge === undefined ? undefined : Math.min(merge.bottom, bottom) - row + 1}
									/>
								);
							})}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function GridCell({
	cell,
	columns,
	rows,
}: {
	readonly cell: SheetCell | undefined;
	readonly columns: number | undefined;
	readonly rows: number | undefined;
}) {
	return (
		<td
			colSpan={columns}
			data-number={typeof cell?.value === "number" ? "" : undefined}
			rowSpan={rows}
			title={cell?.formula === undefined ? undefined : `=${cell.formula}`}
		>
			{cell?.text || (cell?.formula === undefined ? undefined : `=${cell.formula}`)}
		</td>
	);
}

/** The merged ranges that show, by their first cell, and the cells they cover. */
function mergedIn(merges: readonly Range[], bottom: number, right: number) {
	const starts = new Map<string, Range>();
	const covered = new Set<string>();
	for (const merge of merges) {
		if (merge.top > bottom || merge.left > right) continue;
		starts.set(`${merge.top} ${merge.left}`, merge);
		for (let row = merge.top; row <= Math.min(merge.bottom, bottom); row++)
			for (let column = merge.left; column <= Math.min(merge.right, right); column++)
				if (row !== merge.top || column !== merge.left) covered.add(`${row} ${column}`);
	}
	return { starts, covered };
}
