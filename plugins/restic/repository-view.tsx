// A repository's page: where it is, the run under way, and its tabs.

import { Button, EmptyState, Link, SegmentedControl } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ErrorLine, useAction, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useEffect, useRef, useState } from "react";
import { CompareTab } from "./compare-tab.tsx";
import type { NextRuns, Progress, Run, Snapshots, Stats } from "./contract.ts";
import { formatBytes, formatTime } from "./format.ts";
import { ResticIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import styles from "./restic.module.css";
import { RetentionTab } from "./retention-tab.tsx";
import { ActivityTab, ProgressCard } from "./runs-view.tsx";
import { SnapshotsTab } from "./snapshots-tab.tsx";
import { VerifyTab } from "./verify-tab.tsx";
import type { DrillStart, HeldRepository, Reading, RepositoryProps } from "./view-types.ts";

const TABS = [
	["snapshots", "tabSnapshots"],
	["compare", "tabCompare"],
	["retention", "tabRetention"],
	["verify", "tabVerify"],
	["activity", "tabActivity"],
] as const;
type Tab = (typeof TABS)[number][0];

export function RepositoryScreen({ workspace, thing, held }: RepositoryProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { connection, next, runs, progress } = held.data;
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
			held={held}
			key={connection.repositoryId}
			location={connection.location}
			machine={connection.machine}
			next={next}
			progress={progress}
			read={read}
			runs={runs}
			workspace={workspace}
		/>
	);
}

function Connected({
	held,
	read,
	workspace,
	machine,
	location,
	next,
	runs,
	progress,
}: {
	readonly held: HeldRepository;
	readonly read: Reading;
	readonly workspace: WorkspaceId;
	readonly machine: MachineId;
	readonly location: string;
	readonly next: NextRuns;
	readonly runs: readonly Run[];
	readonly progress: Progress | null;
}) {
	const { t } = useMessages(messages);
	const machines = useMachines(workspace);
	const machineName =
		machines.kind === "ready" ? machines.rows.find((row) => row.machine === machine)?.name : undefined;
	const [tab, setTab] = useState<Tab>("snapshots");
	const [drillStart, setDrillStart] = useState<DrillStart>();
	const [found, setFound] = useState<Snapshots>();
	const [stats, setStats] = useState<Stats>();
	const loading = useAction(held);
	const measuring = useAction(held);
	const starting = useAction(held);
	// Any answer is as good as another, so a load beside one still out is no mistake.
	const load = () => {
		// A failure shows once, by the snapshots.
		void measuring.overlap(async (ctx) => setStats(await read.stats({}, ctx)));
		return loading.overlap(async (ctx) => setFound(await read.snapshots({}, ctx)));
	};
	const latest = useRef(load);
	const loaded = useRef(false);
	const running = progress !== null;
	const [ended] = runs;
	const changed = !running && (ended?.kind === "backup" || ended?.kind === "forget");
	// Once at first, then after each run that may have added or removed snapshots: measuring reads Restic's whole index.
	useEffect(() => {
		if (loaded.current && !changed) return;
		loaded.current = true;
		void latest.current();
	}, [changed]);

	const run = held.can.run;
	const lastBackup = runs.find(
		({ kind, outcome }) => kind === "backup" && (outcome === "succeeded" || outcome === "warning"),
	);
	const facts = [
		stats === undefined ? "" : t("statsFacts", stats.snapshots, formatBytes(stats.stored)),
		lastBackup === undefined ? "" : t("lastBackup", formatTime(lastBackup.startedAt)),
		next.backup === null ? "" : t("nextBackup", formatTime(next.backup)),
	].filter(Boolean);

	return (
		<div className={styles.screen} data-restic-screen={tab}>
			<header className={styles.header}>
				<span className={styles.location}>
					{machineName === undefined ? location : `${location} · ${machineName}`}
				</span>
				<div className={styles.actions}>
					<Button data-restic-refresh="" hierarchy="secondary" onClick={load} pending={loading.pending}>
						{loading.error === undefined ? t("refresh") : t("retry")}
					</Button>
					{run === undefined ? null : (
						<Button
							data-restic-backup=""
							disabled={running}
							onClick={() => starting.run((ctx) => run.backup({}, ctx))}
							pending={starting.pending}
						>
							{t("backupNow")}
						</Button>
					)}
				</div>
			</header>
			{facts.length === 0 ? null : (
				<p className={styles.muted} data-restic-stats="">
					{facts.join(" · ")}
				</p>
			)}
			<ErrorLine text={starting.error} />
			{progress === null ? null : <ProgressCard held={held} progress={progress} />}
			<div className={styles.tabs}>
				<SegmentedControl.Root<Tab>
					aria-label={t("tabs")}
					onValueChange={([chosen]) => {
						// A press on the shown one leaves it.
						if (chosen === undefined) return;
						setDrillStart(undefined);
						setTab(chosen);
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
					onDrill={(start) => {
						setDrillStart(start);
						setTab("verify");
					}}
					pending={loading.pending}
					read={read}
				/>
			) : tab === "compare" ? (
				<CompareTab held={held} read={read} snapshots={found?.snapshots ?? []} />
			) : tab === "retention" ? (
				<RetentionTab held={held} read={read} />
			) : tab === "verify" ? (
				<VerifyTab held={held} snapshots={found?.snapshots ?? []} start={drillStart} />
			) : (
				<ActivityTab held={held} />
			)}
		</div>
	);
}
