// A repository's page: its snapshots and what they hold, two of them compared, the retention check, and its drills.

import { Button, Chip, EmptyState, Link, SegmentedControl, Table } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	InputRow,
	PickRow,
	RowList,
	RowNote,
	SearchField,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import {
	type Change,
	type Comparison,
	DEFAULT_DRILL_MIB,
	DEFAULT_SAMPLE_FILES,
	type Drill,
	type DrillOutcome,
	type DrillStage,
	type Listing,
	type RepositoryKind,
	type RetentionReport,
	type Snapshot,
	type Snapshots,
} from "./contract.ts";
import { formatBytes, formatTime } from "./format.ts";
import { ResticIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import styles from "./restic.module.css";

export const REPOSITORY_READ = ["connection", "drills", "stage"] as const;

type Props = ThingViewProps<typeof RepositoryKind, typeof REPOSITORY_READ>;
type HeldRepository = Props["held"];
type Reading = NonNullable<HeldRepository["can"]["read"]>;
type Tab = "snapshots" | "compare" | "retention" | "drills";
/** What a drill starts from when a folder's button opens it. */
type DrillStart = { readonly snapshot: string; readonly path: string };

const TABS = [
	["snapshots", "tabSnapshots"],
	["compare", "tabCompare"],
	["retention", "tabRetention"],
	["drills", "tabDrills"],
] as const;

export function RepositoryScreen({ workspace, thing, held }: Props) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { connection, drills, stage } = held.data;
	const read = held.can.read;
	// Read taken back: the page host draws what remains.
	if (read === undefined) return null;
	if (connection === null) {
		return (
			<EmptyState.Root data-restic-disconnected="">
				<EmptyState.Illustration>
					<ResticIcon size={64} />
				</EmptyState.Illustration>
				<EmptyState.Copy>
					<EmptyState.Title level={2}>{t("disconnectedTitle")}</EmptyState.Title>
					<EmptyState.Body>{t("disconnectedBody")}</EmptyState.Body>
				</EmptyState.Copy>
				<EmptyState.Actions>
					<Link
						data-restic-open-settings=""
						href={links.href({ kind: "thing", workspace, thing }, { kind: "settings" })}
					>
						{t("openSettings")}
					</Link>
				</EmptyState.Actions>
			</EmptyState.Root>
		);
	}
	// Another repository starts the page over: nothing read from the last one stays.
	return (
		<Connected
			drills={drills}
			held={held}
			key={connection.repositoryId}
			location={connection.location}
			read={read}
			stage={stage}
		/>
	);
}

function Connected({
	held,
	read,
	location,
	drills,
	stage,
}: {
	readonly held: HeldRepository;
	readonly read: Reading;
	readonly location: string;
	readonly drills: readonly Drill[];
	readonly stage: DrillStage | null;
}) {
	const { t } = useMessages(messages);
	const [tab, setTab] = useState<Tab>("snapshots");
	const [drillStart, setDrillStart] = useState<DrillStart>();
	const [found, setFound] = useState<Snapshots>();
	const loading = useAction(held);
	// Any answer is as good as another, so a load beside one still out is no mistake.
	const load = () =>
		loading.overlap(async (ctx) => {
			setFound(await read.snapshots({}, ctx));
		});
	const first = useRef(load);
	useEffect(() => {
		void first.current();
	}, []);

	return (
		<div className={styles.screen} data-restic-screen={tab}>
			<header className={styles.header}>
				<span className={styles.location}>{location}</span>
				<Button data-restic-refresh="" hierarchy="secondary" onClick={load} pending={loading.pending}>
					{loading.error === undefined ? t("refresh") : t("retry")}
				</Button>
			</header>
			<div className={styles.tabs}>
				<SegmentedControl.Root<Tab>
					aria-label={t("tabs")}
					onValueChange={([next]) => {
						// A press on the shown one leaves it.
						if (next !== undefined) setTab(next);
					}}
					value={[tab]}
				>
					{TABS.map(([value, label]) => (
						<SegmentedControl.Item data-restic-tab={value} key={value} value={value}>
							{t(label)}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
			</div>
			<ErrorLine text={loading.error} />
			{tab === "snapshots" ? (
				<SnapshotsTab
					found={found}
					held={held}
					read={read}
					onDrill={(start) => {
						setDrillStart(start);
						setTab("drills");
					}}
					pending={loading.pending}
				/>
			) : tab === "compare" ? (
				<CompareTab held={held} read={read} snapshots={found?.snapshots ?? []} />
			) : tab === "retention" ? (
				<RetentionTab held={held} read={read} />
			) : (
				<DrillsTab
					drills={drills}
					held={held}
					snapshots={found?.snapshots ?? []}
					stage={stage}
					start={drillStart}
				/>
			)}
		</div>
	);
}

function SnapshotsTab({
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
	const action = useAction(held);
	// The folder asked for last: a slower answer for an earlier one is dropped.
	const wanted = useRef("");
	const open = (path: string) => {
		wanted.current = path;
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
			<div className={styles.bar}>
				<Button data-restic-back="" hierarchy="secondary" onClick={onClose}>
					{t("backToSnapshots")}
				</Button>
				{held.can.drill === undefined ? null : (
					<Button
						data-restic-drill-folder=""
						hierarchy="secondary"
						onClick={() => onDrill({ snapshot: snapshot.id, path })}
					>
						{t("drillFolder")}
					</Button>
				)}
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

function labelOf(snapshot: Snapshot): string {
	return `${formatTime(snapshot.time)} · ${snapshot.host} · ${snapshot.shortId}`;
}

const CHANGE_LABEL = { added: "changeAdded", removed: "changeRemoved", changed: "changeModified" } as const;
const CHANGE_LOOK = { added: "positive", removed: "negative", changed: "neutral" } as const satisfies Record<
	Change["kind"],
	string
>;

function CompareTab({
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

function RetentionTab({ held, read }: { readonly held: HeldRepository; readonly read: Reading }) {
	const { t } = useMessages(messages);
	const [report, setReport] = useState<RetentionReport>();
	const action = useAction(held);
	const stale = report?.groups.filter((group) => group.stale).length ?? 0;
	const due = report?.groups.reduce((sum, group) => sum + group.remove, 0) ?? 0;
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
			</div>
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

const OUTCOME = {
	running: ["outcomeRunning", "neutral"],
	passed: ["outcomePassed", "positive"],
	failed: ["outcomeFailed", "negative"],
	skipped: ["outcomeSkipped", "warning"],
	cancelled: ["outcomeCancelled", "neutral"],
	interrupted: ["outcomeInterrupted", "warning"],
} as const satisfies Record<DrillOutcome, readonly [string, string]>;

const STAGE = { listing: "stageListing", restoring: "stageRestoring", checking: "stageChecking" } as const;

function DrillsTab({
	held,
	drills,
	stage,
	snapshots,
	start,
}: {
	readonly held: HeldRepository;
	readonly snapshots: readonly Snapshot[];
	readonly start: DrillStart | undefined;
	readonly drills: readonly Drill[];
	readonly stage: DrillStage | null;
}) {
	const { t } = useMessages(messages);
	const drill = held.can.drill;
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
	return (
		<>
			<RowNote>{t("drillNote")}</RowNote>
			{drill === undefined ? null : stage !== null ? (
				<div className={styles.card} data-restic-stage={stage}>
					<div className={styles.bar}>
						<output className={styles.grow}>{t(STAGE[stage])}</output>
						<Button
							data-restic-cancel=""
							hierarchy="secondary"
							onClick={() => action.run((ctx) => drill.cancelDrill({}, ctx))}
							pending={action.pending}
						>
							{t("drillCancel")}
						</Button>
					</div>
				</div>
			) : (
				<>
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
							<InputRow
								data={{ "data-restic-path": "" }}
								label={t("drillPath")}
								onChange={setPath}
								value={path}
							/>
						)}
						<InputRow
							data={{ "data-restic-limit": "" }}
							label={t("drillLimit")}
							onChange={setLimit}
							value={limit}
						/>
					</RowList>
					<div className={styles.actions}>
						<Button
							data-restic-start=""
							disabled={!ready}
							onClick={() =>
								action.run((ctx) =>
									drill.startDrill(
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
				</>
			)}
			<ErrorLine text={action.error} />
			<h3 className={styles.heading}>{t("drillHistory")}</h3>
			{drills.length === 0 ? (
				<p className={styles.muted}>{t("noDrills")}</p>
			) : (
				drills.map((each) => <DrillCard drill={each} key={each.id} />)
			)}
		</>
	);
}

function DrillCard({ drill }: { readonly drill: Drill }) {
	const { t } = useMessages(messages);
	const [label, look] = OUTCOME[drill.outcome];
	return (
		<article className={styles.card} data-restic-drill={drill.outcome}>
			<div className={styles.bar}>
				<strong className={styles.grow}>
					{drill.scope.kind === "path" ? drill.scope.path : t("drillOfSample", drill.scope.files)}
				</strong>
				<Chip.Root semantic={look}>
					<Chip.Label>{t(label)}</Chip.Label>
				</Chip.Root>
			</div>
			<span className={styles.muted}>
				{formatTime(drill.startedAt)} · <code>{drill.snapshot.slice(0, 8)}</code>
			</span>
			{drill.expected === 0 ? null : (
				<span>
					{t("drillFiles", drill.verified, drill.expected)} · {formatBytes(drill.bytes)}
				</span>
			)}
			{drill.problem === "" ? null : <span className={styles.problem}>{drill.problem}</span>}
			{drill.fingerprint === "" ? null : (
				<span className={styles.muted} title={drill.fingerprint}>
					{t("drillFingerprint", drill.fingerprint.slice(0, 16))}
				</span>
			)}
		</article>
	);
}
