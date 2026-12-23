// What a fleet row opens under itself: a container's log, read on every two seconds while it follows, and a stack's
// Compose file.

import { Button } from "@earendil-works/elanor-react";
import { type Access, ErrorLine, type Held, RowNote, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { EndpointKind } from "./contract.ts";
import { useEvery } from "./every.ts";
import { messages } from "./messages.ts";
import styles from "./portainer.module.css";
import type { ContainerStats, LogLine, LogPage, StackFile, StackRow } from "./rows.ts";

const STATS_MS = 5_000;
const FOLLOW_MS = 2_000;
const FIRST_LINES = 200;
const MAX_LINES = 5_000;

type Contract = (typeof EndpointKind)["contract"];
type Inspect = Access<Contract, "inspect">;
type AnyHeld = Held<Contract, readonly ["hasKey"]>;

export function LogsPanel({
	held,
	inspect,
	environment,
	container,
	name,
}: {
	readonly held: AnyHeld;
	readonly inspect: Inspect;
	readonly environment: number;
	readonly container: string;
	readonly name: string;
}) {
	const { t } = useMessages(messages);
	const reading = useAction(held);
	const [lines, setLines] = useState<readonly LogLine[] | undefined>(undefined);
	const [cut, setCut] = useState(false);
	const [follow, setFollow] = useState(true);
	const since = useRef<string | undefined>(undefined);
	const box = useRef<HTMLPreElement>(null);
	// Whether the reader is at the end: new lines then keep it in sight, else they don't move the page under them.
	const atEnd = useRef(true);

	// One read at a time: a slow answer never lands after a newer one, and the next round reads on from it.
	const busy = useRef(false);
	const readOn = async () => {
		if (busy.current) return;
		busy.current = true;
		await reading.run(async (ctx) => {
			const from = since.current;
			const params = { environment, container, ...(from === undefined ? { tail: FIRST_LINES } : { since: from }) };
			const page = (await inspect.examine({ workflow: "container.logs", params }, ctx)).result as LogPage;
			since.current = page.next ?? undefined;
			setLines((now = []) => [...now, ...page.lines].slice(-MAX_LINES));
			if (page.truncated || page.lines.length >= FIRST_LINES) setCut(true);
		});
		busy.current = false;
	};
	useEvery(FOLLOW_MS, () => void readOn(), follow);

	// biome-ignore lint/correctness/useExhaustiveDependencies: scrolls once the new lines are drawn.
	useLayoutEffect(() => {
		if (atEnd.current && box.current !== null) box.current.scrollTop = box.current.scrollHeight;
	}, [lines]);

	return (
		<div className={styles.panel} data-portainer-logs={name}>
			<div className={styles.panelHead}>
				<span className={styles.muted}>{t("logsOf", name)}</span>
				<Button
					aria-pressed={follow}
					data-portainer-follow=""
					density="compact"
					hierarchy={follow ? "secondary" : "tertiary"}
					onClick={() => setFollow(!follow)}
				>
					{t(follow ? "following" : "follow")}
				</Button>
			</div>
			{cut ? <RowNote>{t("logsCut")}</RowNote> : null}
			{lines === undefined ? (
				reading.error === undefined ? (
					<RowNote>{t("loading")}</RowNote>
				) : null
			) : lines.length === 0 ? (
				<RowNote>{t("noLogs")}</RowNote>
			) : (
				<pre
					className={styles.code}
					onScroll={({ currentTarget: at }) => {
						atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight < 24;
					}}
					ref={box}
					// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region has to be reachable by keyboard.
					tabIndex={0}
				>
					{lines.map((line, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: lines carry no id, and only ever grow at the end.
						<span data-stream={line.stream} key={index}>
							<time className={styles.logTime} dateTime={line.time}>
								{clock(line.time)}
							</time>
							{plain(line.text)}
							{"\n"}
						</span>
					))}
				</pre>
			)}
			<ErrorLine text={reading.error} />
		</div>
	);
}

/** What a running container uses now, measured every few seconds while its row is open. */
export function StatsLine({
	held,
	read,
	environment,
	container,
}: {
	readonly held: AnyHeld;
	readonly read: Access<Contract, "read">;
	readonly environment: number;
	readonly container: string;
}) {
	const { t } = useMessages(messages);
	const measuring = useAction(held);
	const [stats, setStats] = useState<ContainerStats | undefined>(undefined);
	const busy = useRef(false);
	const measure = async () => {
		if (busy.current) return;
		busy.current = true;
		await measuring.run(async (ctx) => {
			const params = { environment, container };
			setStats((await read.look({ workflow: "container.stats", params }, ctx)).result as ContainerStats);
		});
		busy.current = false;
	};
	useEvery(STATS_MS, () => void measure());

	if (stats === undefined) return <ErrorLine text={measuring.error} />;
	const { cpuPercent, memoryBytes, memoryLimitBytes, receivedBytes, sentBytes } = stats;
	const parts = [
		cpuPercent === null ? undefined : t("cpuUse", percentFormat.format(cpuPercent / 100)),
		memoryBytes === null || memoryLimitBytes === null
			? undefined
			: t("memoryUse", size(memoryBytes), size(memoryLimitBytes)),
		t("networkUse", size(receivedBytes), size(sentBytes)),
	];
	return (
		<p className={styles.muted} data-portainer-stats="">
			{parts.filter((part) => part !== undefined).join(" · ")}
		</p>
	);
}

const percentFormat = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const UNITS = ["kilobyte", "megabyte", "gigabyte", "terabyte"] as const;

/** A byte count to read at a glance: `1.4 GB`. */
export function size(bytes: number): string {
	const step = Math.min(UNITS.length - 1, bytes < 1e6 ? 0 : Math.floor(Math.log10(bytes) / 3) - 1);
	const value = bytes / 1000 ** (step + 1);
	const maximumFractionDigits = value < 10 ? 1 : 0;
	return new Intl.NumberFormat(undefined, { style: "unit", unit: UNITS[step], maximumFractionDigits }).format(value);
}

const clockFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function clock(time: string): string {
	const at = new Date(time);
	return Number.isNaN(at.getTime()) ? time : clockFormat.format(at);
}

const ESCAPES = new RegExp(
	[
		"\\u001b\\[[0-?]*[ -/]*[@-~]", // colours and cursor moves
		"\\u001b\\][^\\u0007\\u001b]*(?:\\u0007|\\u001b\\\\)", // titles and links
		"\\u001b[@-Z\\\\-_]",
		"[\\u0000-\\u0008\\u000b-\\u001f\\u007f]",
	].join("|"),
	"g",
);

/** A log line without its terminal colours and other control sequences. */
export function plain(text: string): string {
	return text.replace(ESCAPES, "");
}

export function ComposePanel({
	held,
	inspect,
	stack,
}: {
	readonly held: AnyHeld;
	readonly inspect: Inspect;
	readonly stack: StackRow;
}) {
	const { t } = useMessages(messages);
	const reading = useAction(held);
	const [file, setFile] = useState<StackFile | undefined>(undefined);
	// Read again after each deployment, which may have changed it.
	const { id, updatedAt } = stack;
	const { overlap } = reading;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `updatedAt` is why it reads again.
	useEffect(() => {
		let left = false;
		void overlap(async (ctx) => {
			const { result } = await inspect.examine({ workflow: "stack.file", params: { stack: id } }, ctx);
			if (!left) setFile(result as StackFile);
		});
		return () => {
			left = true;
		};
	}, [inspect, id, updatedAt, overlap]);
	return (
		<div className={styles.panel} data-portainer-compose={stack.name}>
			<span className={styles.muted}>{t("composeOf", stack.name)}</span>
			{file === undefined ? (
				reading.error === undefined ? (
					<RowNote>{t("loading")}</RowNote>
				) : null
			) : (
				// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region has to be reachable by keyboard.
				<pre className={styles.code} tabIndex={0}>
					{file.content}
				</pre>
			)}
			{file !== undefined && file.variableNames.length > 0 ? (
				<RowNote>{t("variables", file.variableNames.join(", "))}</RowNote>
			) : null}
			<ErrorLine text={reading.error} />
		</div>
	);
}
