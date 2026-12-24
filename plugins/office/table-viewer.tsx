// The CSV viewer: a table as text in a grid whose rows a person sorts by a column's head and filters, by any cell or by
// a column's own. Only the view changes, never the file.

import { Button, Checkbox, Input, SelectionControlAndLabel, Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { FileViewer, FileViewerProps } from "@earendil-works/pi-roam/v1/web/files";
import { useDeferredValue, useMemo, useState } from "react";
import { columnName } from "./cells.ts";
import { readTable, type TextTable } from "./csv.ts";
import { extensionsOf } from "./formats.ts";
import { messages } from "./messages.ts";
import styles from "./office.module.css";
import { officePlugin } from "./plugin.ts";
import {
	filteredRows,
	hasHead,
	movedColumns,
	type PlacedRow,
	readNumber,
	type Sorting,
	sortedRows,
} from "./table-order.ts";
import { useBytes } from "./viewer-load.ts";

export const TABLE_VIEWER: FileViewer = {
	viewer: officePlugin.id("table"),
	title: messages.message("viewerTable"),
	extensions: extensionsOf("csv"),
	holds: "text",
	component: TableViewer,
};

/** How many rows and columns show first, and how many more each press adds. */
const ROWS = 200;
const COLUMNS = 50;

function TableViewer(props: FileViewerProps) {
	const { t } = useMessages(messages);
	const table = useBytes(props, readTable);
	if (table === undefined) return null;
	return table.rows.length === 0 ? <Text>{t("emptySheet")}</Text> : <TableGrid table={table} />;
}

function TableGrid({ table: { rows } }: { readonly table: TextTable }) {
	const { t } = useMessages(messages);
	const [headed, setHeaded] = useState(() => hasHead(rows));
	const [sorting, setSorting] = useState<Sorting>();
	const [search, setSearch] = useState("");
	const [filters, setFilters] = useState<ReadonlyMap<number, string>>(new Map());
	const [most, setMost] = useState(ROWS);
	const [mostColumns, setMostColumns] = useState(COLUMNS);
	const [before, setBefore] = useState(rows);
	if (before !== rows) {
		// Written again: the filters and the order go with their columns.
		setBefore(rows);
		const to = movedColumns(before, rows, headed);
		setFilters(
			new Map(
				[...filters].flatMap(([column, asked]) => {
					const now = to(column);
					return now === undefined ? [] : [[now, asked] as const];
				}),
			),
		);
		const sorted = sorting === undefined ? undefined : to(sorting.column);
		setSorting(sorting === undefined || sorted === undefined ? undefined : { ...sorting, column: sorted });
	}

	const width = useMemo(() => rows.reduce((widest, row) => Math.max(widest, row.length), 0), [rows]);
	const placed = useMemo(
		() => rows.map((cells, at): PlacedRow => ({ at, cells })).slice(headed ? 1 : 0),
		[rows, headed],
	);
	// A long table keeps up with typing: the rows follow when they can.
	const [asked, wanted] = [useDeferredValue(search), useDeferredValue(filters)];
	const filtered = useMemo(() => filteredRows(placed, asked, wanted), [placed, asked, wanted]);
	const shown = useMemo(() => sortedRows(filtered, sorting), [filtered, sorting]);
	const columns = Array.from({ length: Math.min(width, mostColumns) }, (_, at) => at);
	const nameOf = (column: number) => (headed ? rows[0]?.[column]?.trim() : undefined) || columnName(column);
	const changed = search !== "" || filters.size > 0 || sorting !== undefined;

	return (
		<div className={styles.workbook} data-office-table="">
			<div className={styles.tableBar}>
				<Input
					aria-label={t("searchRows")}
					className={styles.tableSearch}
					data-office-search=""
					onValueChange={setSearch}
					placeholder={t("searchRows")}
					value={search}
				/>
				<SelectionControlAndLabel
					control={
						<Checkbox.Root checked={headed} data-office-headed="" onCheckedChange={(on) => setHeaded(on)}>
							<Checkbox.Indicator />
						</Checkbox.Root>
					}
				>
					{t("firstRowNames")}
				</SelectionControlAndLabel>
				<Text className={styles.tableCount} role="status">
					{shown.length === placed.length
						? t("rowCount", placed.length.toLocaleString(), placed.length === 1)
						: t("rowsOf", shown.length.toLocaleString(), placed.length.toLocaleString())}
				</Text>
				{changed ? (
					<Button
						data-office-reset=""
						hierarchy="tertiary"
						onClick={() => {
							setSearch("");
							setFilters(new Map());
							setSorting(undefined);
						}}
					>
						{t("resetTable")}
					</Button>
				) : null}
			</div>
			<div className={styles.gridFrame}>
				<table className={styles.grid} data-office-sortable="">
					<thead>
						<tr>
							<td />
							{columns.map((column) => {
								const direction =
									sorting?.column !== column ? undefined : sorting.down ? "descending" : "ascending";
								return (
									<th aria-sort={direction} key={column} scope="col">
										<button
											className={styles.sortButton}
											data-office-sort={column}
											onClick={() => setSorting(nextSorting(sorting, column))}
											title={t("sortBy", nameOf(column))}
											type="button"
										>
											<span className={styles.columnTitle}>{nameOf(column)}</span>
											<span aria-hidden="true">
												{direction === undefined ? "" : direction === "ascending" ? "↑" : "↓"}
											</span>
										</button>
									</th>
								);
							})}
						</tr>
						<tr className={styles.filters}>
							<td />
							{columns.map((column) => (
								<th key={column}>
									<input
										aria-label={t("filterColumn", nameOf(column))}
										data-office-filter={column}
										onChange={({ target }) => {
											const next = new Map(filters);
											if (target.value === "") next.delete(column);
											else next.set(column, target.value);
											setFilters(next);
										}}
										placeholder={t("filter")}
										size={1}
										title={t("filterHelp")}
										type="text"
										value={filters.get(column) ?? ""}
									/>
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{shown.slice(0, most).map(({ at, cells }) => (
							<tr key={at}>
								<th scope="row">{at + 1}</th>
								{columns.map((column) => {
									const text = cells[column] ?? "";
									return (
										<td
											data-number={isAmount(text) ? "" : undefined}
											key={column}
											title={text.length > 40 ? text : undefined}
										>
											{text}
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{shown.length === 0 ? <Text>{t("noRowsMatch")}</Text> : null}
			{shown.length <= most && width <= mostColumns ? null : (
				<div className={styles.more}>
					{shown.length > most ? (
						<Button data-office-more-rows="" hierarchy="secondary" onClick={() => setMost(most + ROWS)}>
							{t("moreRows")}
						</Button>
					) : null}
					{width > mostColumns ? (
						<Button
							data-office-more-columns=""
							hierarchy="secondary"
							onClick={() => setMostColumns(mostColumns + COLUMNS)}
						>
							{t("moreColumns")}
						</Button>
					) : null}
				</div>
			)}
		</div>
	);
}

/** Whether `text` reads as an amount: a code with leading zeros doesn't. */
function isAmount(text: string): boolean {
	return !/^0\d/.test(text) && readNumber(text) !== undefined;
}

/** What a press on `column`'s head makes of the order: up, then down, then as in the file. */
function nextSorting(sorting: Sorting | undefined, column: number): Sorting | undefined {
	if (sorting?.column !== column) return { column, down: false };
	return sorting.down ? undefined : { column, down: true };
}
