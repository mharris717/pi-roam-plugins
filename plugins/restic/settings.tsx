// A repository's settings: its connection, what is backed up to it, when, and the retention policy.

import { Button, TextArea } from "@earendil-works/elanor-react";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	ErrorLine,
	InputRow,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useState } from "react";
import type { Plan, Policy, RepositoryKind, Schedule } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./restic.module.css";

export const SETTINGS_READ = ["connection", "policy", "plan", "schedules", "next", "progress"] as const;

type Props = ThingSettingsProps<typeof RepositoryKind, typeof SETTINGS_READ>;

export function RepositorySettings(props: Props) {
	const { connection, plan, policy, schedules, next, progress } = props.held.data;
	return (
		<div className={styles.settings} data-restic-settings="">
			<ConnectionSection {...props} running={progress !== null} />
			{/* Another person's save starts a form over from what is stored now. */}
			{connection === null ? null : (
				<>
					<PlanSection key={`plan ${JSON.stringify(plan)}`} {...props} />
					<ScheduleSection key={`schedules ${JSON.stringify(schedules)}`} {...props} timeZone={next.timeZone} />
				</>
			)}
			<PolicySection key={`policy ${JSON.stringify(policy)}`} {...props} />
		</div>
	);
}

/** The lines of `text` that say something. */
const linesOf = (text: string): string[] =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);

const namesOf = (text: string): string[] => linesOf(text.replaceAll(",", "\n"));

function ConnectionSection({ workspace, held, readOnly, running }: Props & { readonly running: boolean }) {
	const { t } = useMessages(messages);
	const { connection } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const machines = useMachines(workspace);
	const rows = machines.kind === "ready" ? machines.rows : [];
	const usable = rows.filter(({ access }) => access === "use");
	const action = useAction(held);
	const [changing, setChanging] = useState(false);
	const [picked, setPicked] = useState<MachineId>();
	const [location, setLocation] = useState("");
	const [create, setCreate] = useState(false);
	const [password, setPassword] = useState("");
	const [credentials, setCredentials] = useState("");
	const [notice, setNotice] = useState(false);
	const machine = usable.find((row) => row.machine === (picked ?? connection?.machine)) ?? usable[0];

	const close = () => {
		setChanging(false);
		setPassword("");
		setCredentials("");
	};
	const connect = async () => {
		if (edit === undefined || machine === undefined || location.trim() === "" || password === "") return;
		setNotice(false);
		const result = await action.run((ctx) =>
			edit.connect(
				{
					machine: machine.machine,
					create,
					location,
					password,
					credentials: linesOf(credentials).map((line) => {
						const at = line.indexOf("=");
						const name = at < 0 ? line : line.slice(0, at);
						return { name: name.trim(), value: at < 0 ? "" : line.slice(at + 1).trim() };
					}),
				},
				ctx,
			),
		);
		if (result.kind !== "done") return;
		close();
		setNotice(true);
	};

	return (
		<section className={styles.section}>
			<RowHeading>{t("connectionHeading")}</RowHeading>
			{connection === null ? null : (
				<RowList>
					<ValueRow
						label={t("machineLabel")}
						value={rows.find((row) => row.machine === connection.machine)?.name ?? "–"}
					/>
					<ValueRow data={{ "data-restic-location": "" }} label={t("locationLabel")} value={connection.location} />
					<ValueRow label={t("repositoryId")} value={connection.repositoryId.slice(0, 10)} />
				</RowList>
			)}
			{edit === undefined ? (
				connection === null ? (
					<RowNote>{t("connectionReadOnly")}</RowNote>
				) : null
			) : connection === null || changing ? (
				<>
					{machines.kind === "ready" && usable.length === 0 ? <RowNote>{t("noMachines")}</RowNote> : null}
					<RowList>
						<PickRow
							data={{ "data-restic-machine": "" }}
							description={t("machineHint")}
							label={t("machineLabel")}
							onPick={setPicked}
							options={usable.map((row) => ({ value: row.machine, label: row.name }))}
							placeholder="–"
							value={(machine?.machine ?? "") as MachineId}
						/>
						<InputRow
							data={{ "data-restic-input": "location" }}
							label={t("locationLabel")}
							onChange={setLocation}
							placeholder="/srv/backups"
							value={location}
						/>
						<InputRow
							data={{ "data-restic-input": "password" }}
							label={t("passwordLabel")}
							onChange={setPassword}
							onSubmit={connect}
							secret
							value={password}
						/>
						<SwitchRow
							checked={create}
							data={{ "data-restic-create": "" }}
							description={t("createHint")}
							label={t("createLabel")}
							onChange={setCreate}
						/>
					</RowList>
					<RowNote>{t("locationHint")}</RowNote>
					{create ? <RowNote>{t("passwordWarning")}</RowNote> : null}
					<div className={styles.field}>
						<span className={styles.label}>{t("credentialsLabel")}</span>
						<TextArea
							aria-label={t("credentialsLabel")}
							autoComplete="off"
							data-restic-credentials=""
							onValueChange={(value: string) => setCredentials(value)}
							spellCheck={false}
							value={credentials}
						/>
						<span className={styles.muted}>{t("credentialsHint")}</span>
					</div>
					<div className={styles.actions}>
						<Button
							data-restic-connect=""
							disabled={machine === undefined || location.trim() === "" || password === ""}
							onClick={connect}
							pending={action.pending}
						>
							{t("connectAction")}
						</Button>
						{connection === null ? null : (
							<Button hierarchy="secondary" onClick={close}>
								{t("cancel")}
							</Button>
						)}
					</div>
				</>
			) : (
				<div className={styles.actions}>
					<Button
						hierarchy="secondary"
						onClick={() => {
							setLocation(connection.location);
							setPicked(undefined);
							setCreate(false);
							setNotice(false);
							setChanging(true);
						}}
					>
						{t("reconnectAction")}
					</Button>
					<Button
						data-restic-disconnect=""
						hierarchy="secondary"
						onClick={() => {
							setNotice(false);
							void action.run((ctx) => edit.disconnect({}, ctx));
						}}
						pending={action.pending}
						semantic="negative"
					>
						{t("disconnectAction")}
					</Button>
				</div>
			)}
			<ErrorLine text={action.error} />
			{notice && connection !== null ? <output className={styles.notice}>{t("connectedNotice")}</output> : null}
			{edit === undefined || connection === null || changing ? null : (
				<>
					<div className={styles.actions}>
						<Button
							data-restic-unlock=""
							disabled={running}
							hierarchy="secondary"
							onClick={() => action.run((ctx) => edit.unlock({}, ctx))}
						>
							{t("unlockAction")}
						</Button>
					</div>
					<RowNote>{t("unlockNote")}</RowNote>
				</>
			)}
		</section>
	);
}

/** A labelled box of lines. */
function LinesField({
	name,
	label,
	hint,
	value,
	onChange,
}: {
	readonly name: string;
	readonly label: string;
	readonly hint: string;
	readonly value: string;
	readonly onChange: (value: string) => void;
}) {
	return (
		<div className={styles.field}>
			<span className={styles.label}>{label}</span>
			<TextArea
				aria-label={label}
				autoComplete="off"
				data-restic-lines={name}
				onValueChange={(next: string) => onChange(next)}
				spellCheck={false}
				value={value}
			/>
			<span className={styles.muted}>{hint}</span>
		</div>
	);
}

function PlanSection({ held, readOnly }: Props) {
	const { t } = useMessages(messages);
	const { plan } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const [paths, setPaths] = useState(plan.paths.join("\n"));
	const [excludes, setExcludes] = useState(plan.excludes.join("\n"));
	const [tags, setTags] = useState(plan.tags.join(", "));
	const [oneFileSystem, setOneFileSystem] = useState(plan.oneFileSystem);
	const [skipUnchanged, setSkipUnchanged] = useState(plan.skipUnchanged);
	const save = async () => {
		if (edit === undefined) return;
		const next: Plan = {
			paths: linesOf(paths),
			excludes: linesOf(excludes),
			tags: namesOf(tags),
			oneFileSystem,
			skipUnchanged,
		};
		await action.run((ctx) => edit.setPlan(next, ctx));
	};
	return (
		<section className={styles.section}>
			<RowHeading>{t("planHeading")}</RowHeading>
			{edit === undefined ? (
				<RowList>
					<ValueRow label={t("planPaths")} value={plan.paths.join(", ") || t("planNone")} />
					<ValueRow label={t("planExcludes")} value={plan.excludes.join(", ")} />
					<ValueRow label={t("planTags")} value={plan.tags.join(", ")} />
				</RowList>
			) : (
				<>
					<LinesField
						hint={t("planPathsHint")}
						label={t("planPaths")}
						name="paths"
						onChange={setPaths}
						value={paths}
					/>
					<LinesField
						hint={t("planExcludesHint")}
						label={t("planExcludes")}
						name="excludes"
						onChange={setExcludes}
						value={excludes}
					/>
					<RowList>
						<InputRow
							data={{ "data-restic-plan-tags": "" }}
							description={t("planTagsHint")}
							label={t("planTags")}
							onChange={setTags}
							onSubmit={save}
							value={tags}
						/>
						<SwitchRow
							checked={oneFileSystem}
							description={t("planOneFileSystemHint")}
							label={t("planOneFileSystem")}
							onChange={setOneFileSystem}
						/>
						<SwitchRow
							checked={skipUnchanged}
							description={t("planSkipUnchangedHint")}
							label={t("planSkipUnchanged")}
							onChange={setSkipUnchanged}
						/>
					</RowList>
					<div className={styles.actions}>
						<Button data-restic-save-plan="" onClick={save} pending={action.pending}>
							{t("savePlan")}
						</Button>
					</div>
				</>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

const SCHEDULED = [
	["backup", "scheduleBackup"],
	["check", "scheduleCheck"],
	["forget", "scheduleForget"],
] as const;

const FREQUENCIES = [
	["off", "everyOff"],
	["hourly", "everyHourly"],
	["daily", "everyDaily"],
	["weekly", "everyWeekly"],
	["monthly", "everyMonthly"],
] as const;

/** 2023-01-01 was a Sunday. */
const WEEKDAYS = Array.from({ length: 7 }, (_none, day) => ({
	value: String(day),
	label: new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(new Date(2023, 0, 1 + day)),
}));

/** A schedule while it is edited: `at` as typed. */
type Draft = Pick<Schedule, "every" | "weekday"> & { readonly at: string; readonly minute: string };

const draftOf = ({ every, at, weekday }: Schedule): Draft => ({
	every,
	weekday,
	at,
	minute: String(Number(at.slice(3))),
});

/** What `draft` stands for, or the message that says what is wrong with it. */
export function scheduleOf({ every, at, weekday, minute }: Draft): Schedule | "badTime" | "badMinute" {
	if (every === "hourly") {
		if (!/^[0-5]?\d$/.test(minute.trim())) return "badMinute";
		return { every, weekday, at: `00:${minute.trim().padStart(2, "0")}` };
	}
	const [, hour, minutes] = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(at.trim()) ?? [];
	if (hour === undefined) return "badTime";
	return { every, weekday, at: `${hour.padStart(2, "0")}:${minutes}` };
}

function ScheduleSection({ held, readOnly, timeZone }: Props & { readonly timeZone: string }) {
	const { t } = useMessages(messages);
	const { schedules } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const [drafts, setDrafts] = useState({
		backup: draftOf(schedules.backup),
		forget: draftOf(schedules.forget),
		check: draftOf(schedules.check),
	});
	const [percent, setPercent] = useState(String(schedules.checkPercent));
	const [wrong, setWrong] = useState<"badTime" | "badMinute" | "badPercent">();
	const change = (which: keyof typeof drafts, part: Partial<Draft>) =>
		setDrafts((now) => ({ ...now, [which]: { ...now[which], ...part } }));

	const save = async () => {
		if (edit === undefined) return;
		const backup = scheduleOf(drafts.backup);
		if (typeof backup === "string") return setWrong(backup);
		const check = scheduleOf(drafts.check);
		if (typeof check === "string") return setWrong(check);
		const forget = scheduleOf(drafts.forget);
		if (typeof forget === "string") return setWrong(forget);
		if (!/^\d{1,3}$/.test(percent.trim()) || Number(percent) > 100) return setWrong("badPercent");
		setWrong(undefined);
		await action.run((ctx) => edit.setSchedules({ backup, forget, check, checkPercent: Number(percent) }, ctx));
	};

	return (
		<section className={styles.section} data-restic-schedule="">
			<RowHeading>{t("scheduleHeading")}</RowHeading>
			<RowNote>{t("scheduleNote", timeZone)}</RowNote>
			{SCHEDULED.map(([which, label]) => {
				const draft = drafts[which];
				const picking =
					edit === undefined ? {} : { onPick: (every: Schedule["every"]) => change(which, { every }) };
				return (
					<RowList key={which}>
						<PickRow
							data={{ "data-restic-every": which }}
							label={t(label)}
							options={FREQUENCIES.map(([value, name]) => ({ value, label: t(name) }))}
							value={draft.every}
							{...picking}
						/>
						{draft.every === "off" ? null : (
							<>
								{draft.every === "weekly" ? (
									<PickRow
										label={t("scheduleDay")}
										options={WEEKDAYS}
										value={String(draft.weekday)}
										{...(edit === undefined
											? {}
											: { onPick: (day: string) => change(which, { weekday: Number(day) }) })}
									/>
								) : null}
								{edit === undefined ? (
									<ValueRow label={t("scheduleAt")} value={draft.at} />
								) : draft.every === "hourly" ? (
									<InputRow
										data={{ "data-restic-minute": which }}
										label={t("scheduleMinute")}
										onChange={(minute) => change(which, { minute })}
										onSubmit={save}
										value={draft.minute}
									/>
								) : (
									<InputRow
										data={{ "data-restic-at": which }}
										label={t("scheduleAt")}
										onChange={(at) => change(which, { at })}
										onSubmit={save}
										value={draft.at}
									/>
								)}
								{which === "check" ? (
									edit === undefined ? (
										<ValueRow label={t("checkPercent")} value={String(schedules.checkPercent)} />
									) : (
										<InputRow
											data={{ "data-restic-check-percent": "" }}
											label={t("checkPercent")}
											onChange={setPercent}
											onSubmit={save}
											value={percent}
										/>
									)
								) : null}
							</>
						)}
					</RowList>
				);
			})}
			{edit === undefined ? null : (
				<div className={styles.actions}>
					<Button data-restic-save-schedule="" onClick={save} pending={action.pending}>
						{t("saveSchedule")}
					</Button>
				</div>
			)}
			<ErrorLine text={wrong === undefined ? action.error : t(wrong)} />
		</section>
	);
}

const RULES = [
	["last", "keepLast"],
	["hourly", "keepHourly"],
	["daily", "keepDaily"],
	["weekly", "keepWeekly"],
	["monthly", "keepMonthly"],
	["yearly", "keepYearly"],
	["maxAgeHours", "maxAge"],
] as const;

function PolicySection({ held, readOnly }: Props) {
	const { t } = useMessages(messages);
	const { policy } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const [numbers, setNumbers] = useState(() =>
		Object.fromEntries(RULES.map(([rule]) => [rule, String(policy[rule])] as const)),
	);
	const [within, setWithin] = useState(policy.within);
	const [tags, setTags] = useState(policy.tags.join(", "));
	const [groupBy, setGroupBy] = useState(policy.groupBy);
	const [invalid, setInvalid] = useState<"badNumber" | "badWithin">();

	const groups = [
		{ value: "host,paths", label: t("groupHostPaths") },
		{ value: "host", label: t("groupHost") },
		{ value: "paths", label: t("groupPaths") },
		{ value: "tags", label: t("groupTags") },
		{ value: "", label: t("groupNone") },
	] as const;

	const save = async () => {
		if (edit === undefined) return;
		const bad = RULES.some(([rule]) => !/^\d{1,4}$/.test((numbers[rule] ?? "").trim()));
		const wrong = bad ? "badNumber" : /^(\d{1,5}[ymdh])*$/.test(within.trim()) ? undefined : "badWithin";
		setInvalid(wrong);
		if (wrong !== undefined) return;
		const value = (rule: (typeof RULES)[number][0]) => Number(numbers[rule]);
		const next: Policy = {
			last: value("last"),
			hourly: value("hourly"),
			daily: value("daily"),
			weekly: value("weekly"),
			monthly: value("monthly"),
			yearly: value("yearly"),
			maxAgeHours: value("maxAgeHours"),
			within: within.trim(),
			tags: tags
				.split(",")
				.map((tag) => tag.trim())
				.filter(Boolean),
			groupBy,
		};
		await action.run((ctx) => edit.setPolicy(next, ctx));
	};

	return (
		<section className={styles.section}>
			<RowHeading>{t("policyHeading")}</RowHeading>
			<RowNote>{t("policyNote")}</RowNote>
			<RowList>
				{RULES.map(([rule, label]) => {
					const description = rule === "maxAgeHours" ? { description: t("maxAgeHint") } : {};
					return edit === undefined ? (
						<ValueRow key={rule} label={t(label)} value={String(policy[rule])} {...description} />
					) : (
						<InputRow
							data={{ "data-restic-rule": rule }}
							key={rule}
							label={t(label)}
							onChange={(value) => setNumbers((now) => ({ ...now, [rule]: value }))}
							onSubmit={save}
							value={numbers[rule] ?? ""}
							{...description}
						/>
					);
				})}
				{edit === undefined ? (
					<>
						<ValueRow label={t("keepWithin")} value={policy.within} />
						<ValueRow label={t("keepTags")} value={policy.tags.join(", ")} />
					</>
				) : (
					<>
						<InputRow
							data={{ "data-restic-rule": "within" }}
							description={t("keepWithinHint")}
							label={t("keepWithin")}
							onChange={setWithin}
							onSubmit={save}
							value={within}
						/>
						<InputRow
							data={{ "data-restic-rule": "tags" }}
							description={t("keepTagsHint")}
							label={t("keepTags")}
							onChange={setTags}
							onSubmit={save}
							value={tags}
						/>
					</>
				)}
				<PickRow
					label={t("groupBy")}
					options={groups}
					value={edit === undefined ? policy.groupBy : groupBy}
					{...(edit === undefined ? {} : { onPick: setGroupBy })}
				/>
			</RowList>
			{edit === undefined ? null : (
				<div className={styles.actions}>
					<Button data-restic-save-policy="" onClick={save} pending={action.pending}>
						{t("savePolicy")}
					</Button>
				</div>
			)}
			<ErrorLine text={invalid === undefined ? action.error : t(invalid)} />
		</section>
	);
}
