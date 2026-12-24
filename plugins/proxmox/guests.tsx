// The guests of a cluster: a filter over every virtual machine and container, one row each with its load and its likely
// next action, and behind its name every power action and its snapshots. Whatever loses something asks first.
import { Button, Checkbox, Chip, Input, SegmentedControl } from "@earendil-works/elanor-react";
import {
	ConfirmPopover,
	ErrorLine,
	ExpandLessIcon,
	ExpandMoreIcon,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, useEffect, useId, useState } from "react";
import type { Backups, Change, ChangeResult, GuestRow, GuestStatus, PowerAction, SnapshotRow } from "./contract.ts";
import { type ClusterHeld, Cpu, Usage } from "./dashboard.tsx";
import { bytes, duration, moment } from "./format.ts";
import { messages } from "./messages.ts";
import { Metrics } from "./metrics.tsx";
import styles from "./proxmox.module.css";
import { SNAPSHOT_NAME } from "./workflows.ts";

type Filter = "all" | "running" | "stopped";
const FILTERS: readonly Filter[] = ["all", "running", "stopped"];

export function Guests({ held, guests }: { readonly held: ClusterHeld; readonly guests: readonly GuestRow[] }) {
	const { t } = useMessages(messages);
	const [filter, setFilter] = useState<Filter>("all");
	const [query, setQuery] = useState("");
	const [open, setOpen] = useState<number>();
	const shown = guests.filter((guest) => matches(guest, filter, query));
	return (
		<section className={styles.section} data-proxmox-guests={shown.length}>
			<h3 className={styles.subtitle}>{t("guests")}</h3>
			{guests.length === 0 ? (
				<p className={styles.muted}>{t("noGuests")}</p>
			) : (
				<>
					<div className={styles.toolbar}>
						<SegmentedControl.Root<Filter>
							aria-label={t("filterStatus")}
							value={[filter]}
							onValueChange={([next]) => {
								if (next !== undefined) setFilter(next);
							}}
						>
							{FILTERS.map((each) => (
								<SegmentedControl.Item key={each} value={each} data-proxmox-filter={each}>
									{t(each)}
								</SegmentedControl.Item>
							))}
						</SegmentedControl.Root>
						<Input
							className={styles.search}
							aria-label={t("search")}
							placeholder={t("search")}
							value={query}
							onChange={(event) => setQuery(event.currentTarget.value)}
							data-proxmox-search=""
						/>
					</div>
					{shown.length === 0 ? (
						<p className={styles.muted}>{t("noMatch")}</p>
					) : (
						<ul className={styles.rows}>
							{shown.map((guest) => (
								<Guest
									key={guest.vmid}
									held={held}
									guest={guest}
									open={open === guest.vmid}
									onToggle={() => setOpen((now) => (now === guest.vmid ? undefined : guest.vmid))}
								/>
							))}
						</ul>
					)}
				</>
			)}
		</section>
	);
}

function matches(guest: GuestRow, filter: Filter, query: string): boolean {
	const running = guest.status === "running" || guest.status === "paused";
	if (filter === "running" && !running) return false;
	if (filter === "stopped" && (running || guest.template)) return false;
	const words = query
		.toLowerCase()
		.split(/\s+/)
		.filter((word) => word !== "");
	const text = [guest.name, guest.vmid, guest.node, ...guest.tags].join(" ").toLowerCase();
	return words.every((word) => text.includes(word));
}

const STATUS: Readonly<Record<GuestStatus, "neutral" | "positive" | "warning">> = {
	running: "positive",
	paused: "warning",
	stopped: "neutral",
	unknown: "warning",
};

/** The power actions that make sense of a guest as it is, its likely next one first. */
function actionsOf({ template, status, type }: GuestRow): readonly PowerAction[] {
	if (template) return [];
	switch (status) {
		case "running":
			return type === "qemu" ? ["shutdown", "reboot", "pause", "stop", "reset"] : ["shutdown", "reboot", "stop"];
		case "paused":
			return type === "qemu" ? ["resume", "stop", "reset"] : ["stop"];
		case "stopped":
			return ["start"];
		case "unknown":
			return [];
	}
}

/** Makes a change to one guest, and says what came of it until the next. */
function useChange(held: ClusterHeld, guest: GuestRow) {
	const action = useAction(held);
	const [result, setResult] = useState<ChangeResult>();
	const { operate, read } = held.can;
	const { vmid, name } = guest;
	const { overlap } = useAction(held);
	const { overview } = held.data;
	const following = result?.state === "running" ? result.upid : undefined;
	const ended = overview?.tasks.find((task) => task.upid === following)?.endedAt !== null;
	// A task slower than the change waited for is followed until it ends. One not listed (any more) is asked for each time
	// the cluster was read.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `readAt` is when to look again.
	useEffect(() => {
		if (following === undefined || read === undefined || !ended) return;
		let current = true;
		void overlap((ctx) => read.task({ upid: following }, ctx)).then((answer) => {
			if (!current || answer.kind !== "done" || answer.value.state === "running") return;
			const { state, detail } = answer.value;
			setResult((now) => (now?.upid === following ? { ...now, state, detail } : now));
		});
		return () => {
			current = false;
		};
	}, [following, ended, read, overlap, overview?.readAt]);
	return {
		may: operate !== undefined,
		pending: action.pending,
		error: action.error,
		result,
		change: async (change: Change) => {
			if (operate === undefined) return false;
			setResult(undefined);
			const settled = await action.run((ctx) => operate.change({ vmid, guest: name, change }, ctx));
			if (settled.kind !== "done") return false;
			setResult(settled.value);
			return settled.value.state !== "failed";
		},
	};
}
type Changing = ReturnType<typeof useChange>;

function Guest({
	held,
	guest,
	open,
	onToggle,
}: {
	readonly held: ClusterHeld;
	readonly guest: GuestRow;
	readonly open: boolean;
	readonly onToggle: () => void;
}) {
	const { t } = useMessages(messages);
	const changing = useChange(held, guest);
	const [likely] = actionsOf(guest);
	const live = guest.status === "running" || guest.status === "paused";
	const about = [
		`${guest.type === "qemu" ? t("virtualMachine") : t("container")} ${guest.vmid}`,
		guest.node,
		...(guest.uptime === null || guest.uptime === 0 ? [] : [t("up", duration(guest.uptime))]),
	];
	return (
		<li data-proxmox-guest={guest.vmid} data-proxmox-status={guest.status}>
			<div className={styles.guest}>
				<div className={styles.identity}>
					<div className={styles.line}>
						<button
							type="button"
							className={styles.disclosure}
							aria-expanded={open}
							aria-label={t("details", guest.name)}
							onClick={onToggle}
						>
							<span className={styles.name}>{guest.name}</span>
							{open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
						</button>
						<Chip.Root
							variant="soft"
							density="compact"
							semantic={guest.template ? "neutral" : STATUS[guest.status]}
						>
							<Chip.Label>{guest.template ? t("template") : t(guest.status)}</Chip.Label>
						</Chip.Root>
						{guest.lock === null ? null : (
							<Chip.Root variant="soft" density="compact" semantic="warning">
								<Chip.Label>{t("locked", guest.lock)}</Chip.Label>
							</Chip.Root>
						)}
						{guest.tags.map((tag) => (
							<Chip.Root key={tag} variant="outline" density="compact">
								<Chip.Label>{tag}</Chip.Label>
							</Chip.Root>
						))}
					</div>
					<span className={styles.muted}>{about.join(" · ")}</span>
				</div>
				<div className={styles.guestFigures}>
					{live ? (
						<>
							<Cpu cpu={guest.cpu} cpus={guest.cpus} />
							<Usage label={t("memory")} used={guest.memory} total={guest.maxMemory} />
						</>
					) : null}
				</div>
				<div className={styles.guestActions}>
					{likely === undefined || !changing.may ? null : (
						<PowerButton action={likely} guest={guest} changing={changing} />
					)}
				</div>
			</div>
			{changing.result === undefined && changing.error === undefined && !open ? null : (
				<div className={styles.details}>
					<Outcome changing={changing} />
					{open ? <GuestDetails held={held} guest={guest} changing={changing} /> : null}
				</div>
			)}
		</li>
	);
}

/** What the last change came to. */
function Outcome({ changing: { result, error } }: { readonly changing: Changing }) {
	const { t } = useMessages(messages);
	if (error !== undefined) return <ErrorLine text={error} />;
	if (result === undefined) return null;
	if (result.state === "failed")
		return (
			<div data-proxmox-outcome="failed">
				<ErrorLine text={t("changeFailed", result.detail)} />
			</div>
		);
	return (
		<output className={styles.muted} data-proxmox-outcome={result.state}>
			{result.state === "running"
				? t("changeRunning")
				: result.detail === ""
					? t("changeDone")
					: t("changeWarned", result.detail)}
		</output>
	);
}

/** Every action that makes sense now, and the snapshots. */
function GuestDetails({
	held,
	guest,
	changing,
}: {
	readonly held: ClusterHeld;
	readonly guest: GuestRow;
	readonly changing: Changing;
}) {
	const [, ...rest] = actionsOf(guest);
	return (
		<>
			{rest.length === 0 || !changing.may ? null : (
				<div className={styles.toolbar}>
					{rest.map((action) => (
						<PowerButton key={action} action={action} guest={guest} changing={changing} />
					))}
				</div>
			)}
			{guest.template ? null : <Metrics held={held} node={guest.node} vmid={guest.vmid} />}
			<Snapshots held={held} guest={guest} changing={changing} />
			<BackupsOf held={held} guest={guest} changing={changing} />
		</>
	);
}

/** One power action; those that interrupt the guest ask first. */
function PowerButton({
	action,
	guest,
	changing,
}: {
	readonly action: PowerAction;
	readonly guest: GuestRow;
	readonly changing: Changing;
}) {
	const { t } = useMessages(messages);
	const run = () => changing.change({ kind: "power", action });
	const harsh = action === "stop" || action === "reset";
	const button = (
		<Button
			hierarchy="secondary"
			semantic={harsh ? "negative" : "neutral"}
			pending={changing.pending}
			data-proxmox-power={action}
			{...(asks(action) ? {} : { onClick: () => void run() })}
		>
			{t(action)}
		</Button>
	);
	if (!asks(action)) return button;
	return (
		<ConfirmPopover
			trigger={button}
			title={t(`${action}Title`, guest.name)}
			text={t(`${action}Text`)}
			act={t(action)}
			onConfirm={async () => {
				await run();
			}}
			data={{ "data-proxmox-confirm": action }}
		/>
	);
}

function asks(action: PowerAction): action is "shutdown" | "reboot" | "stop" | "reset" {
	return action === "shutdown" || action === "reboot" || action === "stop" || action === "reset";
}

function Snapshots({
	held,
	guest,
	changing,
}: {
	readonly held: ClusterHeld;
	readonly guest: GuestRow;
	readonly changing: Changing;
}) {
	const { t } = useMessages(messages);
	const { overlap, error } = useAction(held);
	const read = held.can.read;
	const [snapshots, setSnapshots] = useState<readonly SnapshotRow[]>();
	const { vmid, lock } = guest;
	const { result } = changing;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a change's end, or a lock coming or going, is when the list may differ.
	useEffect(() => {
		if (read === undefined) return;
		let shown = true;
		void overlap((ctx) => read.snapshots({ vmid }, ctx)).then((answer) => {
			if (shown && answer.kind === "done") setSnapshots(answer.value);
		});
		return () => {
			shown = false;
		};
	}, [read, overlap, vmid, lock, result]);
	return (
		<div className={styles.section} data-proxmox-snapshots={snapshots?.length}>
			<h4 className={styles.subtitle}>{t("snapshots")}</h4>
			<ErrorLine text={error} />
			{snapshots === undefined ? null : snapshots.length === 0 ? (
				<p className={styles.muted}>{t("noSnapshots")}</p>
			) : (
				<ul className={styles.rows}>
					{snapshots.map((snapshot) => (
						<Snapshot key={snapshot.name} snapshot={snapshot} changing={changing} />
					))}
				</ul>
			)}
			{changing.may && !guest.template ? <TakeSnapshot guest={guest} changing={changing} /> : null}
		</div>
	);
}

function Snapshot({ snapshot, changing }: { readonly snapshot: SnapshotRow; readonly changing: Changing }) {
	const { t } = useMessages(messages);
	const { name, description, createdAt } = snapshot;
	return (
		<li className={styles.snapshot} data-proxmox-snapshot={name}>
			<div className={styles.identity}>
				<div className={styles.line}>
					<span className={styles.name}>{name}</span>
					{snapshot.memory ? (
						<Chip.Root variant="outline" density="compact">
							<Chip.Label>{t("withMemory")}</Chip.Label>
						</Chip.Root>
					) : null}
					{snapshot.current ? (
						<Chip.Root variant="soft" density="compact">
							<Chip.Label>{t("currentParent")}</Chip.Label>
						</Chip.Root>
					) : null}
				</div>
				<span className={styles.muted}>
					{[...(createdAt === null ? [] : [moment(createdAt)]), ...(description === "" ? [] : [description])].join(
						" · ",
					)}
				</span>
			</div>
			{changing.may ? (
				<div className={styles.line}>
					<ConfirmPopover
						trigger={
							<Button hierarchy="secondary" pending={changing.pending} data-proxmox-rollback="">
								{t("rollback")}
							</Button>
						}
						title={t("rollbackTitle", name)}
						text={t("rollbackText")}
						act={t("rollback")}
						onConfirm={async () => {
							await changing.change({ kind: "snapshot-rollback", snapshot: name });
						}}
						data={{ "data-proxmox-confirm": "rollback" }}
					/>
					<ConfirmPopover
						trigger={
							<Button
								hierarchy="secondary"
								semantic="negative"
								pending={changing.pending}
								data-proxmox-delete-snapshot=""
							>
								{t("remove")}
							</Button>
						}
						title={t("removeTitle", name)}
						text={t("removeText")}
						act={t("remove")}
						onConfirm={async () => {
							await changing.change({ kind: "snapshot-delete", snapshot: name });
						}}
						data={{ "data-proxmox-confirm": "delete" }}
					/>
				</div>
			) : null}
		</li>
	);
}

const NAME = new RegExp(SNAPSHOT_NAME);

function TakeSnapshot({ guest, changing }: { readonly guest: GuestRow; readonly changing: Changing }) {
	const { t } = useMessages(messages);
	const id = useId();
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [memory, setMemory] = useState(false);
	// Only a running virtual machine has memory to keep.
	const hasMemory = guest.type === "qemu" && guest.status !== "stopped";
	const take = async (event: FormEvent) => {
		event.preventDefault();
		if (!NAME.test(name)) return;
		const taken = await changing.change({
			kind: "snapshot-create",
			snapshot: name,
			description: description.trim(),
			memory: memory && hasMemory,
		});
		if (!taken) return;
		setName("");
		setDescription("");
	};
	return (
		<form className={styles.section} onSubmit={take} data-proxmox-take="">
			<div className={styles.fields}>
				<div className={styles.field}>
					<label htmlFor={`${id}-name`}>{t("snapshotName")}</label>
					<Input
						id={`${id}-name`}
						value={name}
						maxLength={40}
						onChange={(event) => setName(event.currentTarget.value)}
						data-proxmox-snapshot-name=""
					/>
					{name === "" || NAME.test(name) ? null : <span>{t("snapshotNameHint")}</span>}
				</div>
				<div className={styles.field}>
					<label htmlFor={`${id}-description`}>{t("snapshotDescription")}</label>
					<Input
						id={`${id}-description`}
						value={description}
						maxLength={500}
						onChange={(event) => setDescription(event.currentTarget.value)}
						data-proxmox-snapshot-description=""
					/>
				</div>
			</div>
			<div className={styles.toolbar}>
				<Button
					type="submit"
					hierarchy="secondary"
					disabled={!NAME.test(name)}
					pending={changing.pending}
					data-proxmox-take-snapshot=""
				>
					{t("takeSnapshot")}
				</Button>
				{hasMemory ? (
					// biome-ignore lint/a11y/noLabelWithoutControl: Elanor's checkbox is the control inside.
					<label className={styles.line}>
						<Checkbox.Root checked={memory} onCheckedChange={setMemory} data-proxmox-snapshot-memory="">
							<Checkbox.Indicator />
						</Checkbox.Root>
						<span className={styles.muted}>{t("snapshotMemory")}</span>
					</label>
				) : null}
			</div>
		</form>
	);
}

/** The guest's backups, and a new one to a storage that takes them. */
function BackupsOf({
	held,
	guest,
	changing,
}: {
	readonly held: ClusterHeld;
	readonly guest: GuestRow;
	readonly changing: Changing;
}) {
	const { t } = useMessages(messages);
	const { overlap, error } = useAction(held);
	const read = held.can.read;
	const [found, setFound] = useState<Backups>();
	const { vmid, lock } = guest;
	const { result } = changing;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a change's end, or a lock coming or going, is when the list may differ.
	useEffect(() => {
		if (read === undefined) return;
		let shown = true;
		void overlap((ctx) => read.backups({ vmid }, ctx)).then((answer) => {
			if (shown && answer.kind === "done") setFound(answer.value);
		});
		return () => {
			shown = false;
		};
	}, [read, overlap, vmid, lock, result]);
	const several = (found?.storages.length ?? 0) > 1;
	return (
		<div className={styles.section} data-proxmox-backups={found?.backups.length}>
			<h4 className={styles.subtitle}>{t("backups")}</h4>
			<ErrorLine text={error} />
			{found === undefined ? null : found.backups.length === 0 ? (
				<p className={styles.muted}>{t(found.storages.length === 0 ? "noBackupStorage" : "noBackups")}</p>
			) : (
				<ul className={styles.rows}>
					{found.backups.map((backup) => (
						<li key={backup.volid} className={styles.snapshot} data-proxmox-backup={backup.volid}>
							<div className={styles.identity}>
								<div className={styles.line}>
									<span className={styles.name}>
										{backup.createdAt === null ? backup.volid : moment(backup.createdAt)}
									</span>
									{backup.protected ? (
										<Chip.Root variant="outline" density="compact">
											<Chip.Label>{t("protectedBackup")}</Chip.Label>
										</Chip.Root>
									) : null}
								</div>
								<span className={styles.muted}>
									{[backup.storage, ...(backup.size === null ? [] : [bytes(backup.size)]), backup.notes]
										.filter((part) => part !== "")
										.join(" · ")}
								</span>
							</div>
						</li>
					))}
				</ul>
			)}
			{changing.may && found !== undefined && found.storages.length > 0 ? (
				<div className={styles.toolbar}>
					{found.storages.map((storage) => (
						<ConfirmPopover
							key={storage}
							trigger={
								<Button hierarchy="secondary" pending={changing.pending} data-proxmox-backup-now={storage}>
									{several ? t("backupTo", storage) : t("backupNow")}
								</Button>
							}
							title={t("backupTitle", guest.name)}
							text={t("backupText")}
							act={t("backupNow")}
							onConfirm={async () => {
								await changing.change({
									kind: "backup",
									storage,
									mode: "snapshot",
									compress: "zstd",
									notes: "",
								});
							}}
							data={{ "data-proxmox-confirm": "backup" }}
						/>
					))}
				</div>
			) : null}
		</div>
	);
}
