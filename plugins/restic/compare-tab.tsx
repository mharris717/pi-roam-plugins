// Two snapshots of a repository compared.

import { Button, Chip, Table } from "@earendil-works/elanor-react";
import { ErrorLine, PickRow, RowList, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Change, Comparison, Snapshot } from "./contract.ts";
import { formatBytes } from "./format.ts";
import { messages } from "./messages.ts";
import styles from "./restic.module.css";
import { type HeldRepository, labelOf, type Reading } from "./view-types.ts";

const CHANGE_LABEL = { added: "changeAdded", removed: "changeRemoved", changed: "changeModified" } as const;
const CHANGE_LOOK = { added: "positive", removed: "negative", changed: "neutral" } as const satisfies Record<
	Change["kind"],
	string
>;

export function CompareTab({
	held,
	read,
	snapshots,
}: {
	readonly held: HeldRepository;
	readonly read: Reading;
	readonly snapshots: readonly Snapshot[];
}) {
	const { t } = useMessages(messages);
	const options = snapshots.map((snapshot) => ({ value: snapshot.id, label: labelOf(snapshot) }));
	// The two newest, until the person picks.
	const [from, setFrom] = useState<string>();
	const [to, setTo] = useState<string>();
	const older = from ?? snapshots[1]?.id ?? "";
	const newer = to ?? snapshots[0]?.id ?? "";
	const [result, setResult] = useState<Comparison>();
	const action = useAction(held);
	const pick = (set: (id: string) => void) => (id: string) => {
		set(id);
		setResult(undefined);
	};
	return (
		<>
			<RowList>
				<PickRow
					label={t("compareFrom")}
					onPick={pick(setFrom)}
					options={options}
					placeholder={t("choose")}
					value={older}
				/>
				<PickRow
					label={t("compareTo")}
					onPick={pick(setTo)}
					options={options}
					placeholder={t("choose")}
					value={newer}
				/>
			</RowList>
			<div className={styles.actions}>
				<Button
					data-restic-compare=""
					disabled={older === "" || newer === "" || older === newer}
					onClick={() =>
						action.run(async (ctx) => {
							setResult(undefined);
							setResult(await read.diff({ from: older, to: newer }, ctx));
						})
					}
					pending={action.pending}
				>
					{t("compareAction")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
			{result === undefined ? null : result.total === 0 ? (
				<p className={styles.muted}>{t("noChanges")}</p>
			) : (
				<>
					<p data-restic-comparison="">
						{t("compareSummary", result.added, result.removed, result.changed)}
						<br />
						<span className={styles.muted}>
							{t("compareBytes", formatBytes(result.addedBytes), formatBytes(result.removedBytes))}
						</span>
					</p>
					<Table.Container>
						<Table.Root>
							<Table.Head>
								<Table.Row>
									<Table.HeaderCell>{t("columnChange")}</Table.HeaderCell>
									<Table.HeaderCell>{t("columnName")}</Table.HeaderCell>
								</Table.Row>
							</Table.Head>
							<Table.Body>
								{result.changes.map((change) => (
									<Table.Row data-restic-change={change.kind} key={`${change.modifier}${change.path}`}>
										<Table.Cell measure="nowrap">
											<Chip.Root semantic={CHANGE_LOOK[change.kind]}>
												<Chip.Label>{t(CHANGE_LABEL[change.kind])}</Chip.Label>
											</Chip.Root>
										</Table.Cell>
										<Table.Cell measure={16}>{change.path}</Table.Cell>
									</Table.Row>
								))}
							</Table.Body>
						</Table.Root>
					</Table.Container>
					{result.total > result.changes.length ? (
						<p className={styles.muted}>{t("showingSome", result.changes.length, result.total)}</p>
					) : null}
				</>
			)}
		</>
	);
}
