// The snapshots of a repository, what each one holds, and restoring from it.

import { Button, Table } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	InputRow,
	PickRow,
	RowList,
	RowNote,
	SearchField,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { Listing, Overwrite, Snapshot, Snapshots } from "./contract.ts";
import { formatBytes, formatTime } from "./format.ts";
import { messages } from "./messages.ts";
import styles from "./restic.module.css";
import type { DrillStart, HeldRepository, Reading } from "./view-types.ts";

export function SnapshotsTab({
	held,
	read,
	found,
	pending,
	onDrill,
}: {
	readonly held: HeldRepository;
	readonly read: Reading;
	readonly found: Snapshots | undefined;
	readonly pending: boolean;
	readonly onDrill: (start: DrillStart) => void;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState<Snapshot>();
	const [filter, setFilter] = useState("");
	if (open !== undefined)
		return <Browser held={held} read={read} onClose={() => setOpen(undefined)} onDrill={onDrill} snapshot={open} />;
	if (found === undefined) return pending ? <p className={styles.muted}>{t("loading")}</p> : null;
	const wanted = filter.trim().toLowerCase();
	const shown = found.snapshots.filter(({ host, paths, tags, shortId }) =>
		[host, shortId, ...paths, ...tags].some((each) => each.toLowerCase().includes(wanted)),
	);
	return (
		<>
			<SearchField autoFocus={false} onChange={setFilter} placeholder={t("filterSnapshots")} value={filter} />
			{shown.length === 0 ? (
				<p className={styles.muted}>{t("noSnapshots")}</p>
			) : (
				<Table.Container>
					<Table.Root data-restic-snapshots={shown.length}>
						<Table.Head>
							<Table.Row>
								<Table.HeaderCell>{t("columnTime")}</Table.HeaderCell>
								<Table.HeaderCell>{t("columnHost")}</Table.HeaderCell>
								<Table.HeaderCell>{t("columnPaths")}</Table.HeaderCell>
								<Table.HeaderCell align="end">{t("columnSize")}</Table.HeaderCell>
							</Table.Row>
						</Table.Head>
						<Table.Body>
							{shown.map((snapshot) => (
								<Table.Row data-restic-snapshot={snapshot.shortId} key={snapshot.id}>
									<Table.Cell measure="nowrap">
										<Table.CellPrimary>
											{/* In the first column, so that a phone shows it without scrolling the table. */}
											<button
												className={styles.link}
												data-restic-browse={snapshot.shortId}
												onClick={() => setOpen(snapshot)}
												type="button"
											>
												{formatTime(snapshot.time)}
											</button>
										</Table.CellPrimary>
										<Table.CellSecondary>
											<code>{snapshot.shortId}</code>
										</Table.CellSecondary>
									</Table.Cell>
									<Table.Cell>{snapshot.host}</Table.Cell>
									<Table.Cell measure={16}>
										<Table.CellPrimary>{snapshot.paths.join(", ")}</Table.CellPrimary>
										{snapshot.tags.length === 0 ? null : (
											<Table.CellSecondary>{snapshot.tags.join(", ")}</Table.CellSecondary>
										)}
									</Table.Cell>
									<Table.Cell align="end" measure="nowrap">
										{snapshot.bytes === null ? "–" : formatBytes(snapshot.bytes)}
									</Table.Cell>
								</Table.Row>
							))}
						</Table.Body>
					</Table.Root>
				</Table.Container>
			)}
			{found.total > found.snapshots.length ? (
				<p className={styles.muted}>{t("showingSome", found.snapshots.length, found.total)}</p>
			) : null}
		</>
	);
}

/** A path's folders from the top, each with its full path. */
export function crumbs(path: string): { readonly name: string; readonly path: string }[] {
	const parts = path.split("/").filter(Boolean);
	return [
		{ name: "/", path: "/" },
		...parts.map((name, index) => ({ name, path: `/${parts.slice(0, index + 1).join("/")}` })),
	];
}

function Browser({
	held,
	read,
	snapshot,
	onClose,
	onDrill,
}: {
	readonly held: HeldRepository;
	readonly read: Reading;
	readonly snapshot: Snapshot;
	readonly onClose: () => void;
	readonly onDrill: (start: DrillStart) => void;
}) {
	const { t } = useMessages(messages);
	const [listing, setListing] = useState<Listing>();
	/** The path the restore form is about; it is shown while there is one. */
	const [restoring, setRestoring] = useState<string>();
	const action = useAction(held);
	// The folder asked for last: a slower answer for an earlier one is dropped.
	const wanted = useRef("");
	const open = (path: string) => {
		wanted.current = path;
		setRestoring(undefined);
		return action.overlap(async (ctx) => {
			const answer = await read.list({ snapshot: snapshot.id, path }, ctx);
			if (wanted.current === path) setListing(answer);
		});
	};
	const first = useRef(open);
	useEffect(() => {
		void first.current("/");
	}, []);
	const path = listing?.path ?? "/";
	return (
		<>
			{restoring === undefined ? null : (
				<RestoreForm
					held={held}
					key={restoring}
					onClose={() => setRestoring(undefined)}
					path={restoring}
					snapshot={snapshot}
				/>
			)}
			<div className={styles.bar}>
				<Button data-restic-back="" hierarchy="secondary" onClick={onClose}>
					{t("backToSnapshots")}
				</Button>
				<div className={styles.actions}>
					{held.can.run === undefined ? null : (
						<Button
							data-restic-drill-folder=""
							hierarchy="secondary"
							onClick={() => onDrill({ snapshot: snapshot.id, path })}
						>
							{t("drillFolder")}
						</Button>
					)}
					{held.can.recover === undefined ? null : (
						<Button data-restic-restore-folder="" hierarchy="secondary" onClick={() => setRestoring(path)}>
							{t("restoreFolder")}
						</Button>
					)}
				</div>
			</div>
			<p className={styles.muted}>
				{formatTime(snapshot.time)} · {snapshot.host} · <code>{snapshot.shortId}</code>
			</p>
			<nav aria-label={t("folderPath")} className={styles.crumbs}>
				{crumbs(path).map((crumb) => (
					<button
						aria-current={crumb.path === path ? "location" : undefined}
						className={styles.link}
						key={crumb.path}
						onClick={() => open(crumb.path)}
						type="button"
					>
						{crumb.name}
					</button>
				))}
				{action.pending ? <span className={styles.muted}>{t("loading")}</span> : null}
			</nav>
			<ErrorLine text={action.error} />
			{listing === undefined ? null : listing.total === 0 ? (
				<p className={styles.muted}>{t("emptyFolder")}</p>
			) : (
				<Table.Container>
					<Table.Root data-restic-listing={listing.path}>
						<Table.Head>
							<Table.Row>
								<Table.HeaderCell>{t("columnName")}</Table.HeaderCell>
								<Table.HeaderCell align="end">{t("columnSize")}</Table.HeaderCell>
								<Table.HeaderCell>{t("columnModified")}</Table.HeaderCell>
							</Table.Row>
						</Table.Head>
						<Table.Body>
							{listing.entries.map((entry) => (
								<Table.Row data-restic-entry={entry.path} key={entry.path}>
									<Table.Cell measure={16}>
										{entry.type === "dir" ? (
											<button className={styles.link} onClick={() => open(entry.path)} type="button">
												{entry.name}/
											</button>
										) : entry.type === "file" && held.can.recover !== undefined ? (
											<button
												className={styles.link}
												data-restic-restore-file={entry.path}
												onClick={() => setRestoring(entry.path)}
												title={t("restoreFile")}
												type="button"
											>
												{entry.name}
											</button>
										) : (
											entry.name
										)}
									</Table.Cell>
									<Table.Cell align="end" measure="nowrap">
										{entry.size === null ? "–" : formatBytes(entry.size)}
									</Table.Cell>
									<Table.Cell measure="nowrap">{formatTime(entry.modified)}</Table.Cell>
								</Table.Row>
							))}
						</Table.Body>
					</Table.Root>
				</Table.Container>
			)}
			{listing !== undefined && listing.total > listing.entries.length ? (
				<p className={styles.muted}>{t("showingSome", listing.entries.length, listing.total)}</p>
			) : null}
		</>
	);
}

const OVERWRITES = [
	["never", "overwriteNever"],
	["if-changed", "overwriteChanged"],
	["if-newer", "overwriteNewer"],
	["always", "overwriteAlways"],
] as const satisfies readonly (readonly [Overwrite, string])[];

/** Asks where to restore `path` to, and starts it. */
function RestoreForm({
	held,
	snapshot,
	path,
	onClose,
}: {
	readonly held: HeldRepository;
	readonly snapshot: Snapshot;
	readonly path: string;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const recover = held.can.recover;
	const action = useAction(held);
	const [target, setTarget] = useState("");
	const [overwrite, setOverwrite] = useState<Overwrite>("never");
	if (recover === undefined) return null;
	const start = async () => {
		if (target.trim() === "") return;
		const result = await action.run((ctx) =>
			recover.restoreTo({ snapshot: snapshot.id, path, target, overwrite }, ctx),
		);
		if (result.kind === "done") onClose();
	};
	return (
		<section className={styles.card} data-restic-restore={path}>
			<h3 className={styles.heading}>{t("restoreHeading", path)}</h3>
			<RowNote>{t("restoreTargetHint")}</RowNote>
			<RowList>
				<InputRow
					autoFocus
					data={{ "data-restic-target": "" }}
					label={t("restoreTarget")}
					onChange={setTarget}
					onSubmit={start}
					placeholder="/srv/restored"
					value={target}
				/>
				<PickRow
					data={{ "data-restic-overwrite": "" }}
					label={t("restoreOverwrite")}
					onPick={setOverwrite}
					options={OVERWRITES.map(([value, label]) => ({ value, label: t(label) }))}
					value={overwrite}
				/>
			</RowList>
			{overwrite === "never" ? null : <RowNote>{t("overwriteWarning")}</RowNote>}
			<div className={styles.actions}>
				<Button
					data-restic-restore-start=""
					disabled={target.trim() === "" || held.data.progress !== null}
					onClick={start}
					pending={action.pending}
				>
					{t("restoreStart")}
				</Button>
				<Button hierarchy="secondary" onClick={onClose}>
					{t("cancel")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</section>
	);
}
