// The endpoint's fleet page (`rcarmo.portainer.fleet`): one environment's stacks and containers, read again every few
// seconds while the page is in sight. See the fleet shows them; the inspect tick adds logs and Compose files under
// their rows, the operate tick the buttons that change them, each asked first.

import { Button } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type Access,
	ConfirmPopover,
	ErrorLine,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SearchField,
	SettingsIcon,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import type { EndpointKind } from "./contract.ts";
import { useEvery } from "./every.ts";
import { PortainerIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { ComposePanel, LogsPanel, StatsLine } from "./panels.tsx";
import styles from "./portainer.module.css";
import type { ContainerRow, EnvironmentRow, StackRow } from "./rows.ts";
import type { WorkflowName } from "./workflows.ts";

export const FLEET_READ = ["hasKey"] as const;
const REFRESH_MS = 10_000;

type FleetProps = ThingViewProps<typeof EndpointKind, typeof FLEET_READ>;
type Held = FleetProps["held"];
type Operate = Access<(typeof EndpointKind)["contract"], "operate">;

interface Fleet {
	readonly environments: readonly EnvironmentRow[];
	/** The environment the rows are of; none when Portainer has none. */
	readonly environment: EnvironmentRow | undefined;
	readonly stacks: readonly StackRow[];
	readonly containers: readonly ContainerRow[];
}

export function FleetScreen({ workspace, thing, held }: FleetProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	if (held.data.hasKey) return <FleetRows held={held} />;
	return (
		<div className={styles.empty} data-portainer-no-key="">
			<PortainerIcon size={32} />
			<h2 className={styles.emptyTitle}>{t("noKeyTitle")}</h2>
			<p className={styles.muted}>{t(held.can.edit === undefined ? "noKeyOther" : "noKeyText")}</p>
			{held.can.edit === undefined ? null : (
				<Button
					data-portainer-open-settings=""
					hierarchy="primary"
					iconStart={<SettingsIcon />}
					onClick={() => links.open({ kind: "thing", workspace, thing }, { kind: "settings" })}
				>
					{t("openSettings")}
				</Button>
			)}
		</div>
	);
}

function FleetRows({ held }: { readonly held: Held }) {
	const { t } = useMessages(messages);
	const loading = useAction(held);
	const [chosen, setChosen] = useState<number | undefined>(undefined);
	const [fleet, setFleet] = useState<Fleet | undefined>(undefined);
	const [filter, setFilter] = useState("");
	// The newest read lands; one it overtook doesn't.
	const newest = useRef(0);
	const read = held.can.read;

	const load = async (wanted = chosen) => {
		if (read === undefined) return;
		const ticket = ++newest.current;
		const look = async (workflow: WorkflowName, params: Record<string, unknown>, ctx: Context) =>
			(await read.look({ workflow, params }, ctx)).result;
		await loading.overlap(async (ctx) => {
			const environments = (await look("endpoint.list", {}, ctx)) as EnvironmentRow[];
			const environment =
				environments.find(({ id }) => id === wanted) ??
				environments.find(({ docker }) => docker) ??
				environments[0];
			const [stacks, containers] =
				environment?.docker === true
					? await Promise.all([
							look("stack.list", { environment: environment.id }, ctx) as Promise<StackRow[]>,
							look("container.list", { environment: environment.id }, ctx) as Promise<ContainerRow[]>,
						])
					: [[], []];
			if (ticket === newest.current) setFleet({ environments, environment, stacks, containers });
		});
	};
	useEvery(REFRESH_MS, () => void load());

	const pick = (id: number) => {
		setChosen(id);
		setFleet((now) =>
			now === undefined
				? now
				: { ...now, environment: now.environments.find((one) => one.id === id), stacks: [], containers: [] },
		);
		void load(id);
	};

	if (fleet === undefined) {
		return (
			<div className={styles.page} data-portainer-fleet="loading">
				{loading.error === undefined ? <RowNote>{t("loading")}</RowNote> : <ErrorLine text={loading.error} />}
				{loading.error === undefined ? null : (
					<div>
						<Button hierarchy="secondary" onClick={() => void load()} pending={loading.pending}>
							{t("refresh")}
						</Button>
					</div>
				)}
			</div>
		);
	}

	const { environments, environment, stacks, containers } = fleet;
	const wanted = filter.trim().toLowerCase();
	const shown = containers.filter((row) =>
		[row.name, row.image, row.stack ?? "", row.state].some((text) => text.toLowerCase().includes(wanted)),
	);
	return (
		<div className={styles.page} data-portainer-fleet="ready">
			<header className={styles.header}>
				<div className={styles.environment}>
					{environments.length > 1 && environment !== undefined ? (
						<RowList>
							<PickRow
								data={{ "data-portainer-environment": "" }}
								label={t("environmentLabel")}
								onPick={(id) => pick(Number(id))}
								options={environments.map(({ id, name }) => ({ value: String(id), label: name }))}
								presentation="dropdown"
								value={String(environment.id)}
							/>
						</RowList>
					) : (
						<h2 className={styles.title}>{environment?.name ?? t("environments")}</h2>
					)}
					{environment === undefined ? null : (
						<EnvironmentLine containers={containers} environment={environment} />
					)}
				</div>
				<Button data-portainer-refresh="" hierarchy="secondary" onClick={() => void load()}>
					{t("refresh")}
				</Button>
			</header>
			<ErrorLine text={loading.error} />
			{environment === undefined ? (
				<RowNote>{t("noEnvironments")}</RowNote>
			) : environment.docker ? (
				<>
					<section className={styles.section}>
						<RowHeading>{t("stacks")}</RowHeading>
						{stacks.length === 0 ? <RowNote>{t("noStacks")}</RowNote> : null}
						<ul className={styles.rows}>
							{stacks.map((stack) => (
								<StackItem
									count={containers.filter((row) => row.stack === stack.name).length}
									held={held}
									key={stack.id}
									onChanged={load}
									stack={stack}
								/>
							))}
						</ul>
					</section>
					<section className={styles.section}>
						<RowHeading>{t("containers")}</RowHeading>
						{containers.length > 5 || filter !== "" ? (
							<SearchField
								autoFocus={false}
								data={{ "data-portainer-filter": "" }}
								onChange={setFilter}
								placeholder={t("filter")}
								value={filter}
							/>
						) : null}
						{shown.length === 0 ? (
							<RowNote>{t(containers.length === 0 ? "noContainers" : "noMatches")}</RowNote>
						) : null}
						<ul className={styles.rows}>
							{shown.map((row) => (
								<ContainerItem
									environment={environment.id}
									held={held}
									managed={stacks.some(({ name }) => name.toLowerCase() === row.stack?.toLowerCase())}
									// A recreated container has a new id under its old name, and its row says how that went.
									key={`${environment.id}:${row.name}`}
									onChanged={load}
									row={row}
								/>
							))}
						</ul>
					</section>
				</>
			) : (
				<RowNote>{t("notDocker")}</RowNote>
			)}
		</div>
	);
}

/** The environment in one line; its counts come from the rows shown, which are newer than Portainer's snapshot. */
function EnvironmentLine({
	environment,
	containers,
}: {
	readonly environment: EnvironmentRow;
	readonly containers: readonly ContainerRow[];
}) {
	const { t } = useMessages(messages);
	const unhealthy = containers.filter(({ health }) => health === "unhealthy").length;
	const parts = [
		t(environment.status === "up" ? "environmentUp" : "environmentDown"),
		environment.dockerVersion === null ? undefined : t("dockerVersion", environment.dockerVersion),
		environment.docker
			? t("running", containers.filter(({ state }) => state === "running").length, containers.length)
			: undefined,
		unhealthy > 0 ? t("unhealthy", unhealthy) : undefined,
	];
	return (
		<p className={styles.line}>
			<Dot tone={environment.status === "down" ? "negative" : unhealthy > 0 ? "warning" : "positive"} />
			{parts.filter((part) => part !== undefined).join(" · ")}
		</p>
	);
}

type Tone = "positive" | "warning" | "negative" | "neutral";

/** A coloured dot beside words that say the same. */
function Dot({ tone }: { readonly tone: Tone }) {
	return <span aria-hidden className={styles.dot} data-tone={tone} />;
}

const STACK_LOOK = {
	active: ["positive", "stackActive"],
	inactive: ["neutral", "stackInactive"],
	deploying: ["warning", "stackDeploying"],
	error: ["negative", "stackError"],
	unknown: ["neutral", "stackUnknown"],
} as const;

function StackItem({
	held,
	stack,
	count,
	onChanged,
}: {
	readonly held: Held;
	readonly stack: StackRow;
	readonly count: number;
	readonly onChanged: () => Promise<void>;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const [notice, setNotice] = useState<string | undefined>(undefined);
	const { inspect, operate } = held.can;
	const [tone, word] = STACK_LOOK[stack.status];
	const about = [t(word), t("stackContainers", count), stack.source === "git" ? t("fromGit") : undefined];
	return (
		<Item
			about={about.filter((part) => part !== undefined).join(" · ")}
			actions={
				<>
					{inspect === undefined ? null : (
						<ToggleButton
							label={t("composeFile")}
							name={stack.name}
							onToggle={() => setOpen(!open)}
							open={open}
						/>
					)}
					{operate === undefined || stack.type === "kubernetes" ? null : (
						<ConfirmPopover
							act={t("redeploy")}
							data={{ "data-portainer-confirm": "redeploy" }}
							onConfirm={async (ctx) => {
								setNotice(undefined);
								try {
									await operate.run({ workflow: "stack.pull-and-update", params: { stack: stack.id } }, ctx);
									setNotice(t("redeployed", stack.name));
								} finally {
									void onChanged();
								}
							}}
							text={t("redeployText", stack.name)}
							title={t("redeployTitle")}
							trigger={<RowButton act="redeploy" label={t("redeploy")} name={stack.name} />}
						/>
					)}
				</>
			}
			data={{ "data-portainer-stack": stack.name }}
			name={stack.name}
			notice={notice}
			tone={tone}
		>
			<ErrorLine text={stack.error ?? undefined} />
			{open && inspect !== undefined ? <ComposePanel held={held} inspect={inspect} stack={stack} /> : null}
		</Item>
	);
}

function containerTone({ state, health }: ContainerRow): Tone {
	if (state === "restarting" || state === "dead" || health === "unhealthy") return "negative";
	if (state === "paused" || health === "starting") return "warning";
	return state === "running" ? "positive" : "neutral";
}

/** What an upgrade answers, as far as the row says it. */
interface Upgraded {
	readonly status: "upgraded" | "rolled-back" | "up-to-date";
	readonly reason?: string | null;
}

function ContainerItem({
	held,
	environment,
	row,
	managed,
	onChanged,
}: {
	readonly held: Held;
	readonly environment: number;
	readonly row: ContainerRow;
	/** Whether its stack is one of Portainer's, which redeploys it. */
	readonly managed: boolean;
	readonly onChanged: () => Promise<void>;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const [notice, setNotice] = useState<string | undefined>(undefined);
	const starting = useAction(held);
	const { read, inspect, operate } = held.can;
	const { name } = row;

	const run = async (access: Operate, workflow: WorkflowName, ctx: Context, more: object = {}) => {
		setNotice(undefined);
		try {
			return (await access.run({ workflow, params: { environment, container: row.id, ...more } }, ctx)).result;
		} finally {
			void onChanged();
		}
	};
	const upgrade = async (access: Operate, ctx: Context) => {
		const { status, reason } = (await run(
			access,
			"container.upgrade",
			ctx,
			row.stack === null ? {} : { allowStack: true },
		)) as Upgraded;
		if (status === "rolled-back") setNotice(t("rolledBack", name, reason ?? ""));
		else setNotice(reason ?? t(status === "upgraded" ? "upgraded" : "upToDate", name));
	};

	const live = row.state === "running" || row.state === "restarting" || row.state === "paused";
	return (
		<Item
			about={[
				row.status,
				row.stack ?? (row.swarmService === null ? undefined : t("swarmTask", row.swarmService)),
				...row.ports,
			]
				.filter((part) => part)
				.join(" · ")}
			actions={
				<>
					{inspect === undefined && (read === undefined || row.state !== "running") ? null : (
						<ToggleButton
							label={t(inspect === undefined ? "usage" : "logs")}
							name={name}
							onToggle={() => setOpen(!open)}
							open={open}
						/>
					)}
					{operate === undefined || row.portainer ? null : (
						<>
							{live ? (
								<>
									<ConfirmPopover
										act={t("restart")}
										data={{ "data-portainer-confirm": "restart" }}
										onConfirm={async (ctx) => void (await run(operate, "container.restart", ctx))}
										text={t("restartText", name)}
										title={t("restartTitle")}
										trigger={<RowButton act="restart" label={t("restart")} name={name} />}
									/>
									<ConfirmPopover
										act={t("stop")}
										data={{ "data-portainer-confirm": "stop" }}
										onConfirm={async (ctx) => void (await run(operate, "container.stop", ctx))}
										text={t("stopText", name)}
										title={t("stopTitle")}
										trigger={<RowButton act="stop" label={t("stop")} name={name} />}
									/>
								</>
							) : (
								<RowButton
									act="start"
									label={t("start")}
									name={name}
									onClick={() => void starting.run((ctx) => run(operate, "container.start", ctx))}
									pending={starting.pending}
								/>
							)}
							{row.swarmService === null && !managed ? (
								<ConfirmPopover
									act={t("upgrade")}
									data={{ "data-portainer-confirm": "upgrade" }}
									onConfirm={(ctx) => upgrade(operate, ctx)}
									text={row.stack === null ? t("upgradeText", name) : t("upgradeOneText", name, row.stack)}
									title={t(row.stack === null ? "upgradeTitle" : "upgradeOneTitle")}
									trigger={<RowButton act="upgrade" label={t("upgrade")} name={name} />}
								/>
							) : null}
						</>
					)}
				</>
			}
			data={{ "data-portainer-container": name }}
			// Docker names an image by its id once its tag has moved to a newer one, and Swarm pins its digest.
			detail={row.image.replace(/(sha256:[0-9a-f]{12})[0-9a-f]+$/, "$1")}
			name={name}
			notice={notice}
			tone={containerTone(row)}
		>
			<ErrorLine text={starting.error} />
			{open && read !== undefined && row.state === "running" ? (
				<StatsLine container={row.id} environment={environment} held={held} key={`stats:${row.id}`} read={read} />
			) : null}
			{open && inspect !== undefined ? (
				// By id: a recreated container's log starts over.
				<LogsPanel
					container={row.id}
					environment={environment}
					held={held}
					inspect={inspect}
					key={row.id}
					name={name}
				/>
			) : null}
		</Item>
	);
}

/** A row: its dot and name, what it is, its buttons at the end (under it on a narrow page), then what they opened. */
function Item({
	name,
	detail,
	about,
	tone,
	actions,
	notice,
	data,
	children,
}: {
	readonly name: string;
	readonly detail?: string;
	readonly about: string;
	readonly tone: Tone;
	readonly actions: ReactNode;
	readonly notice: string | undefined;
	readonly data: Readonly<Record<`data-${string}`, string>>;
	readonly children: ReactNode;
}) {
	return (
		<li className={styles.item} {...data}>
			<div className={styles.itemHead}>
				<div className={styles.itemWords}>
					<span className={styles.itemName}>
						<Dot tone={tone} />
						<strong className={styles.name}>{name}</strong>
						{detail === undefined ? null : <span className={styles.detail}>{detail}</span>}
					</span>
					<span className={styles.about}>{about}</span>
				</div>
				<div className={styles.actions}>{actions}</div>
			</div>
			{notice === undefined ? null : <output className={styles.notice}>{notice}</output>}
			{children}
		</li>
	);
}

/** A row's button, named for its row to a screen reader ("Stop web"). */
function RowButton({
	act,
	label,
	name,
	...props
}: {
	readonly act: string;
	readonly label: string;
	readonly name: string;
} & Omit<Parameters<typeof Button>[0], "children">): ReactElement {
	return (
		<Button
			aria-label={`${label} ${name}`}
			data-portainer-act={act}
			density="compact"
			hierarchy="tertiary"
			{...props}
		>
			{label}
		</Button>
	);
}

function ToggleButton({
	label,
	name,
	open,
	onToggle,
}: {
	readonly label: string;
	readonly name: string;
	readonly open: boolean;
	readonly onToggle: () => void;
}) {
	return <RowButton act="open" aria-expanded={open} label={label} name={name} onClick={onToggle} />;
}
