// What the retention policy would keep and remove, and the cleanup that does it.

import { Button, Chip } from "@earendil-works/elanor-react";
import { ConfirmSheet, ErrorLine, RowNote, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { RetentionReport } from "./contract.ts";
import { formatTime } from "./format.ts";
import { messages } from "./messages.ts";
import styles from "./restic.module.css";
import type { HeldRepository, Reading } from "./view-types.ts";

export function RetentionTab({ held, read }: { readonly held: HeldRepository; readonly read: Reading }) {
	const { t } = useMessages(messages);
	const [report, setReport] = useState<RetentionReport>();
	const [asking, setAsking] = useState(false);
	const action = useAction(held);
	const edit = held.can.edit;
	const { progress } = held.data;
	// The report is from before the cleanup.
	const running = progress !== null;
	useEffect(() => {
		if (running) setReport(undefined);
	}, [running]);
	const stale = report?.groups.filter((group) => group.stale).length ?? 0;
	const due = report?.groups.reduce((sum, group) => sum + group.remove, 0) ?? 0;
	const emptied = report?.groups.some(({ keep }) => keep === 0) ?? false;
	const summary = [stale > 0 ? t("retentionStale", stale) : "", due > 0 ? t("retentionDue", due) : ""].filter(Boolean);
	return (
		<>
			<RowNote>{t("retentionNote")}</RowNote>
			<div className={styles.actions}>
				<Button
					data-restic-check=""
					onClick={() =>
						action.run(async (ctx) => {
							setReport(await read.checkRetention({}, ctx));
						})
					}
					pending={action.pending}
				>
					{t("retentionAction")}
				</Button>
				{/* Offered once the person has seen what goes; Restic refuses to empty a group. */}
				{edit === undefined || due === 0 || emptied ? null : (
					<Button
						data-restic-forget=""
						disabled={running}
						hierarchy="secondary"
						onClick={() => setAsking(true)}
						semantic="negative"
					>
						{t("forgetAction")}
					</Button>
				)}
			</div>
			{asking && edit !== undefined && report !== undefined ? (
				<ConfirmSheet
					act={t("forgetAct")}
					data={{ "data-restic-forget-confirm": "" }}
					onClose={() => setAsking(false)}
					onConfirm={(ctx) => edit.forget({ due: report.due }, ctx)}
					text={t("forgetText", due)}
					title={t("forgetTitle")}
				/>
			) : null}
			<ErrorLine text={action.error} />
			{report === undefined ? null : report.groups.length === 0 ? (
				<p data-restic-retention="empty">{t("retentionEmpty")}</p>
			) : (
				<>
					<p data-restic-retention={summary.length === 0 ? "ok" : "attention"}>
						{summary.length === 0 ? t("retentionOk") : summary.join(" · ")}
					</p>
					{report.groups.map((group) => (
						<section
							className={styles.card}
							data-restic-group={group.stale ? "stale" : "fresh"}
							key={JSON.stringify([group.host, group.paths, group.tags])}
						>
							<div className={styles.bar}>
								<strong className={styles.grow}>
									{[group.host, group.paths.join(", "), group.tags.join(", ")].filter(Boolean).join(" · ") ||
										t("groupNone")}
								</strong>
								<Chip.Root semantic={group.stale ? "negative" : "positive"}>
									<Chip.Label>{group.stale ? t("stale") : t("fresh")}</Chip.Label>
								</Chip.Root>
							</div>
							<span className={styles.muted}>
								{t("newest")}: {formatTime(group.newest)} · {t("retentionKeeps", group.keep)} ·{" "}
								{t("retentionDue", group.remove)}
							</span>
							{group.keep > 0 ? null : <span className={styles.problem}>{t("retentionEmpties")}</span>}
							{group.removable.length === 0 ? null : (
								<ul className={styles.list}>
									{group.removable.map((snapshot) => (
										<li key={snapshot.id}>
											<code>{snapshot.shortId}</code> {formatTime(snapshot.time)}
										</li>
									))}
								</ul>
							)}
							{group.remove > group.removable.length ? (
								<span className={styles.muted}>{t("showingSome", group.removable.length, group.remove)}</span>
							) : null}
						</section>
					))}
				</>
			)}
		</>
	);
}
