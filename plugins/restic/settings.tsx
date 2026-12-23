// A repository's Settings part: its connection (an owner's to make) and the retention policy it is checked against.

import { Button, TextArea } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	InputRow,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMe,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Policy, RepositoryKind } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./restic.module.css";

export const SETTINGS_READ = ["connection", "policy"] as const;

type Props = ThingSettingsProps<typeof RepositoryKind, typeof SETTINGS_READ>;

export function RepositorySettings(props: Props) {
	return (
		<div className={styles.settings} data-restic-settings="">
			<ConnectionSection {...props} />
			{/* Another person's save starts the form over from what is stored now. */}
			<PolicySection key={JSON.stringify(props.held.data.policy)} {...props} />
		</div>
	);
}

function ConnectionSection({ held, readOnly }: Props) {
	const { t } = useMessages(messages);
	const { connection } = held.data;
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const edit = readOnly || !owner ? undefined : held.can.edit;
	const action = useAction(held);
	const [changing, setChanging] = useState(false);
	const [location, setLocation] = useState("");
	const [password, setPassword] = useState("");
	const [credentials, setCredentials] = useState("");
	const [notice, setNotice] = useState(false);

	const close = () => {
		setChanging(false);
		setPassword("");
		setCredentials("");
	};
	const connect = async () => {
		if (edit === undefined || location.trim() === "" || password === "") return;
		setNotice(false);
		const lines = credentials.split("\n").filter((line) => line.trim() !== "");
		const result = await action.run((ctx) =>
			edit.connect(
				{
					location,
					password,
					credentials: lines.map((line) => {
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
					<ValueRow data={{ "data-restic-location": "" }} label={t("locationLabel")} value={connection.location} />
					<ValueRow label={t("repositoryId")} value={connection.repositoryId.slice(0, 10)} />
				</RowList>
			)}
			{edit === undefined ? (
				connection === null ? (
					<RowNote>{t("ownerOnly")}</RowNote>
				) : null
			) : connection === null || changing ? (
				<>
					<RowList>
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
					</RowList>
					<RowNote>{t("locationHint")}</RowNote>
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
							disabled={location.trim() === "" || password === ""}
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
	const [invalid, setInvalid] = useState(false);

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
		setInvalid(bad);
		if (bad) return;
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
			<ErrorLine text={invalid ? t("badNumber") : action.error} />
		</section>
	);
}
