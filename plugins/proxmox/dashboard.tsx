// The cluster's dashboard: how the connection stands, the nodes with their load, the guests (`guests.tsx`), storage and
// recent tasks. A failed reading keeps the last good one on screen and says so above it.
import { Button, Chip, EmptyState, Meter, Notice } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	ExpandLessIcon,
	ExpandMoreIcon,
	RefreshIcon,
	type ThingViewProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { ConnectionForm } from "./connection.tsx";
import type { ClusterKind, NodeRow, Overview, Status, StorageRow, TaskReport, TaskRow } from "./contract.ts";
import { bytes, duration, moment, percent, taskName } from "./format.ts";
import { Guests } from "./guests.tsx";
import { ProxmoxIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { Metrics } from "./metrics.tsx";
import styles from "./proxmox.module.css";

/** What the view reads: its registration's `read` (`web.tsx`). */
export const CLUSTER_READ = ["status", "overview"] as const;

type Props = ThingViewProps<typeof ClusterKind, typeof CLUSTER_READ>;
export type ClusterHeld = Props["held"];

export function ClusterScreen({ held }: Props) {
	const { status, overview } = held.data;
	return (
		<div className={styles.screen} data-proxmox={status.kind}>
			<div className={styles.page}>
				{status.kind === "unconfigured" ? (
					<Unconfigured held={held} />
				) : overview === null ? (
					status.kind === "failed" ? (
						<Problem held={held} status={status} />
					) : (
						<Waiting />
					)
				) : (
					<Dashboard held={held} status={status} overview={overview} />
				)}
			</div>
		</div>
	);
}

function Waiting() {
	const { t } = useMessages(messages);
	return <p className={styles.muted}>{t("connecting")}</p>;
}

/** No connection yet: the form for those who manage the cluster, a word for the rest. */
function Unconfigured({ held }: { readonly held: ClusterHeld }) {
	const { t } = useMessages(messages);
	const manage = held.can.manage;
	return (
		<div className={styles.form}>
			<EmptyState.Root>
				<EmptyState.Illustration>
					<ProxmoxIcon size={40} />
				</EmptyState.Illustration>
				<EmptyState.Body>
					<EmptyState.Copy>
						<EmptyState.Title level={2}>
							{manage === undefined ? t("notConnected") : t("connectTitle")}
						</EmptyState.Title>
						{manage === undefined ? (
							<EmptyState.Description>{t("notConnectedHint")}</EmptyState.Description>
						) : null}
					</EmptyState.Copy>
				</EmptyState.Body>
			</EmptyState.Root>
			{manage === undefined ? null : <ConnectionForm manage={manage} owner={held} now={undefined} />}
		</div>
	);
}

/** Why Proxmox can't be read now, with Refresh. */
function Problem({
	held,
	status,
}: {
	readonly held: ClusterHeld;
	readonly status: Extract<Status, { kind: "failed" }>;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const read = held.can.read;
	return (
		<Notice.Root
			semantic={status.problem === "changed" ? "negative" : "warning"}
			defaultOpen
			data-proxmox-problem={status.problem}
		>
			<Notice.Icon />
			<Notice.Trigger>{t(`problemTitle_${status.problem}`)}</Notice.Trigger>
			{read === undefined ? null : (
				<Notice.Actions>
					<Notice.Action disabled={action.pending} onClick={() => void action.run((ctx) => read.refresh(ctx))}>
						{t("refresh")}
					</Notice.Action>
				</Notice.Actions>
			)}
			<Notice.Detail>
				{status.detail}
				{status.problem === "changed" ? ` ${t("changedHint")}` : null}
			</Notice.Detail>
		</Notice.Root>
	);
}

function Dashboard({
	held,
	status,
	overview,
}: {
	readonly held: ClusterHeld;
	readonly status: Status;
	readonly overview: Overview;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const read = held.can.read;
	const empty = overview.nodes.length === 0 && overview.guests.length === 0;
	return (
		<>
			<header className={styles.header}>
				<div className={`${styles.identity} ${styles.headline}`}>
					<h2 className={styles.title}>{overview.cluster || overview.nodes[0]?.name || t("kindTitle")}</h2>
					<p className={styles.muted}>{t("version", overview.version)}</p>
				</div>
				{/* Unknown for a token that may not ask, or while Proxmox is busy: not to be called a single node then. */}
				{overview.quorate === null && overview.nodes.length > 1 ? null : (
					<Chip.Root variant="soft" semantic={overview.quorate === false ? "negative" : "neutral"}>
						<Chip.Label>
							{overview.quorate === null ? t("standalone") : overview.quorate ? t("quorate") : t("notQuorate")}
						</Chip.Label>
					</Chip.Root>
				)}
				{read === undefined ? null : (
					<Button
						hierarchy="secondary"
						iconStart={<RefreshIcon />}
						pending={action.pending}
						onClick={() => void action.run((ctx) => read.refresh(ctx))}
						data-proxmox-refresh=""
					>
						{t("refresh")}
					</Button>
				)}
			</header>
			<ErrorLine text={action.error} />
			{status.kind === "failed" ? (
				<div className={styles.section}>
					<Problem held={held} status={status} />
					<p className={styles.muted}>{t("lastRead", moment(overview.readAt))}</p>
				</div>
			) : null}
			{empty ? <p className={styles.muted}>{t("nothingVisible")}</p> : null}
			{overview.nodes.length === 0 ? null : (
				<section className={styles.section}>
					<h3 className={styles.subtitle}>{t("nodes")}</h3>
					<div className={styles.cards}>
						{overview.nodes.map((node) => (
							<NodeCard key={node.name} held={held} node={node} />
						))}
					</div>
				</section>
			)}
			{empty ? null : <Guests held={held} guests={overview.guests} />}
			{overview.storages.length === 0 ? null : (
				<section className={styles.section}>
					<h3 className={styles.subtitle}>{t("storage")}</h3>
					<div className={styles.cards}>
						{overview.storages.map((storage) => (
							<StorageCard key={`${storage.node}/${storage.name}`} storage={storage} />
						))}
					</div>
				</section>
			)}
			<Tasks held={held} tasks={overview.tasks} />
		</>
	);
}

function NodeCard({ held, node }: { readonly held: ClusterHeld; readonly node: NodeRow }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	return (
		<article className={open ? `${styles.card} ${styles.wide}` : styles.card} data-proxmox-node={node.name}>
			<div className={styles.cardHead}>
				{node.online ? (
					<button
						type="button"
						className={styles.disclosure}
						aria-expanded={open}
						aria-label={t("nodeMetrics", node.name)}
						onClick={() => setOpen((now) => !now)}
					>
						<span className={styles.name}>{node.name}</span>
						{open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
					</button>
				) : (
					<span className={styles.name}>{node.name}</span>
				)}
				<Chip.Root variant="soft" density="compact" semantic={node.online ? "positive" : "negative"}>
					<Chip.Label>{node.online ? t("online") : t("offline")}</Chip.Label>
				</Chip.Root>
			</div>
			{node.online ? (
				<>
					<Cpu cpu={node.cpu} cpus={node.cpus} />
					<Usage label={t("memory")} used={node.memory} total={node.maxMemory} />
					<Usage label={t("disk")} used={node.disk} total={node.maxDisk} />
					{node.uptime === null ? null : <p className={styles.muted}>{t("up", duration(node.uptime))}</p>}
					{open ? <Metrics held={held} node={node.name} vmid={null} /> : null}
				</>
			) : null}
		</article>
	);
}

function StorageCard({ storage }: { readonly storage: StorageRow }) {
	const { t } = useMessages(messages);
	const where = storage.shared ? t("sharedStorage") : storage.node;
	return (
		<article className={styles.card} data-proxmox-storage={storage.name}>
			<div className={styles.cardHead}>
				<span className={styles.name}>{storage.name}</span>
				{storage.available ? (
					<span className={styles.muted}>{`${where} · ${storage.type}`}</span>
				) : (
					<Chip.Root variant="soft" density="compact" semantic="negative">
						<Chip.Label>{t("unavailable")}</Chip.Label>
					</Chip.Root>
				)}
			</div>
			<Usage label={t("disk")} used={storage.used} total={storage.total} />
		</article>
	);
}

/** CPUs in use, as a share of all of them. */
export function Cpu({ cpu, cpus }: { readonly cpu: number | null; readonly cpus: number | null }) {
	const { t } = useMessages(messages);
	return (
		<Figure
			label={t("cpu")}
			share={cpu}
			text={cpu === null ? t("unknown") : cpus === null ? percent(cpu) : t("cpuOf", percent(cpu), cpus)}
		/>
	);
}

/** Bytes in use of a total. */
export function Usage({
	label,
	used,
	total,
}: {
	readonly label: string;
	readonly used: number | null;
	readonly total: number | null;
}) {
	const { t } = useMessages(messages);
	const known = used !== null && total !== null && total > 0;
	return (
		<Figure
			label={label}
			share={known ? used / total : null}
			text={known ? t("usedOf", bytes(used), bytes(total)) : t("unknown")}
		/>
	);
}

/** A labelled meter: a warning from 80%, negative from 95%; its figure in words beside it. */
function Figure({
	label,
	share,
	text,
}: {
	readonly label: string;
	readonly share: number | null;
	readonly text: string;
}) {
	const semantic = share === null || share < 0.8 ? "neutral" : share < 0.95 ? "warning" : "negative";
	return (
		<div className={styles.figure}>
			<div className={styles.figureHead}>
				<span className={styles.muted}>{label}</span>
				<span className={styles.muted}>{text}</span>
			</div>
			{share === null ? null : (
				<Meter.Root
					aria-label={label}
					aria-valuetext={text}
					semantic={semantic}
					value={Math.min(100, Math.max(0, share * 100))}
				>
					<Meter.Track>
						<Meter.Indicator />
					</Meter.Track>
				</Meter.Root>
			)}
		</div>
	);
}

function Tasks({ held, tasks }: { readonly held: ClusterHeld; readonly tasks: readonly TaskRow[] }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState<string>();
	return (
		<section className={styles.section} data-proxmox-tasks="">
			<h3 className={styles.subtitle}>{t("tasks")}</h3>
			{tasks.length === 0 ? (
				<p className={styles.muted}>{t("noTasks")}</p>
			) : (
				<ul className={styles.rows}>
					{tasks.map((task) => (
						<TaskItem
							key={task.upid}
							held={held}
							task={task}
							open={open === task.upid}
							onToggle={() => setOpen((now) => (now === task.upid ? undefined : task.upid))}
						/>
					))}
				</ul>
			)}
		</section>
	);
}

function TaskItem({
	held,
	task,
	open,
	onToggle,
}: {
	readonly held: ClusterHeld;
	readonly task: TaskRow;
	readonly open: boolean;
	readonly onToggle: () => void;
}) {
	const { t } = useMessages(messages);
	const name = `${taskName(task.type)}${task.target === "" ? "" : ` ${task.target}`}`;
	const running = task.status === null;
	const done = task.status === "OK" || task.status?.startsWith("WARNINGS:") === true;
	return (
		<li data-proxmox-task={task.type}>
			<div className={styles.task}>
				<div className={styles.identity}>
					<button
						type="button"
						className={styles.disclosure}
						aria-expanded={open}
						aria-label={t("taskLog", name)}
						onClick={onToggle}
					>
						<span className={styles.name}>{name}</span>
						{open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
					</button>
					<span className={styles.muted}>{`${moment(task.startedAt)} · ${task.node} · ${task.user}`}</span>
					{running || done ? null : <span className={styles.failed}>{task.status}</span>}
				</div>
				<Chip.Root variant="soft" density="compact" semantic={running ? "neutral" : done ? "positive" : "negative"}>
					<Chip.Label>{running ? t("taskRunning") : done ? t("taskDone") : t("taskFailed")}</Chip.Label>
				</Chip.Root>
			</div>
			{open ? <TaskLog held={held} task={task} /> : null}
		</li>
	);
}

/** A task's log, read as it opens and again when the task ends. */
function TaskLog({ held, task }: { readonly held: ClusterHeld; readonly task: TaskRow }) {
	const { t } = useMessages(messages);
	const { overlap, error } = useAction(held);
	const read = held.can.read;
	const [report, setReport] = useState<TaskReport>();
	const { upid, endedAt } = task;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the end of the task is what makes its log worth reading again.
	useEffect(() => {
		if (read === undefined) return;
		let shown = true;
		void overlap((ctx) => read.task({ upid }, ctx)).then((result) => {
			if (shown && result.kind === "done") setReport(result.value);
		});
		return () => {
			shown = false;
		};
	}, [read, overlap, upid, endedAt]);
	if (error !== undefined) return <ErrorLine text={error} />;
	return (
		<pre className={styles.log} data-proxmox-log="">
			{report === undefined ? "…" : report.log.join("\n") || t("emptyLog")}
		</pre>
	);
}
