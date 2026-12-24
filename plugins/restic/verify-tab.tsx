// Proof that the backups are good: checks of the repository, and restore drills.

import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, InputRow, PickRow, RowList, RowNote, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { DEFAULT_DRILL_MIB, DEFAULT_SAMPLE_FILES, type Snapshot } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./restic.module.css";
import { RunList } from "./runs-view.tsx";
import { type DrillStart, type HeldRepository, labelOf } from "./view-types.ts";

export function VerifyTab({
	held,
	snapshots,
	start,
}: {
	readonly held: HeldRepository;
	readonly snapshots: readonly Snapshot[];
	readonly start: DrillStart | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			{/* Opened from a folder, the drill of that folder is what the person came for. */}
			{start === undefined ? <CheckSection held={held} /> : null}
			<DrillSection held={held} snapshots={snapshots} start={start} />
			{start === undefined ? null : <CheckSection held={held} />}
			<h3 className={styles.heading}>{t("verifyHistory")}</h3>
			<RunList
				empty={t("noVerifies")}
				runs={held.data.runs.filter(({ kind }) => kind === "check" || kind === "drill")}
			/>
		</>
	);
}

/** Restic's own check: a form that starts one. */
function CheckSection({ held }: { readonly held: HeldRepository }) {
	const { t } = useMessages(messages);
	const run = held.can.run;
	const action = useAction(held);
	const [percent, setPercent] = useState("0");
	const value = Number(percent);
	const ready = /^\d{1,3}$/.test(percent.trim()) && value <= 100;
	if (run === undefined) return null;
	return (
		<section className={styles.group}>
			<h3 className={styles.heading}>{t("checkHeading")}</h3>
			<RowNote>{t("checkNote")}</RowNote>
			<RowList>
				<InputRow
					data={{ "data-restic-percent": "" }}
					label={t("checkPercent")}
					onChange={setPercent}
					value={percent}
				/>
			</RowList>
			<div className={styles.actions}>
				<Button
					data-restic-verify=""
					disabled={!ready || held.data.progress !== null}
					onClick={() => action.run((ctx) => run.check({ percent: value }, ctx))}
					pending={action.pending}
				>
					{t("checkStart")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</section>
	);
}

/** Restore drills: a form that starts one. */
function DrillSection({
	held,
	snapshots,
	start,
}: {
	readonly held: HeldRepository;
	readonly snapshots: readonly Snapshot[];
	readonly start: DrillStart | undefined;
}) {
	const { t } = useMessages(messages);
	const run = held.can.run;
	const action = useAction(held);
	const [snapshot, setSnapshot] = useState(start?.snapshot ?? "latest");
	const [scope, setScope] = useState<"sample" | "path">(start === undefined ? "sample" : "path");
	const [path, setPath] = useState(start?.path ?? "/");
	const [files, setFiles] = useState(String(DEFAULT_SAMPLE_FILES));
	const [limit, setLimit] = useState(String(DEFAULT_DRILL_MIB));
	const count = Number(files);
	const maxMiB = Number(limit);
	const ready =
		Number.isInteger(maxMiB) &&
		maxMiB >= 1 &&
		maxMiB <= 1_048_576 &&
		(scope === "path" ? path.startsWith("/") : Number.isInteger(count) && count >= 1 && count <= 500);
	if (run === undefined) return null;
	return (
		<section className={styles.group}>
			<h3 className={styles.heading}>{t("drillHeading")}</h3>
			<RowNote>{t("drillNote")}</RowNote>
			<RowList>
				<PickRow
					label={t("drillSnapshot")}
					onPick={setSnapshot}
					options={[
						{ value: "latest", label: t("latest") },
						...snapshots.map((each) => ({ value: each.id, label: labelOf(each) })),
					]}
					value={snapshot}
				/>
				<PickRow
					label={t("drillScope")}
					onPick={setScope}
					options={[
						{ value: "sample", label: t("scopeSample") },
						{ value: "path", label: t("scopePath") },
					]}
					value={scope}
				/>
				{scope === "sample" ? (
					<InputRow
						data={{ "data-restic-files": "" }}
						label={t("sampleFiles")}
						onChange={setFiles}
						value={files}
					/>
				) : (
					<InputRow data={{ "data-restic-path": "" }} label={t("drillPath")} onChange={setPath} value={path} />
				)}
				<InputRow data={{ "data-restic-limit": "" }} label={t("drillLimit")} onChange={setLimit} value={limit} />
			</RowList>
			<div className={styles.actions}>
				<Button
					data-restic-start=""
					disabled={!ready || held.data.progress !== null}
					onClick={() =>
						action.run((ctx) =>
							run.drill(
								{
									snapshot,
									scope: scope === "path" ? { kind: "path", path } : { kind: "sample", files: count },
									maxMiB,
								},
								ctx,
							),
						)
					}
					pending={action.pending}
				>
					{t("drillStart")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</section>
	);
}
