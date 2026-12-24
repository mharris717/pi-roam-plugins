// The notes' settings: the make form and the Settings part over the same rows. In Settings each row writes only its own
// field, so another editor's change of the others stays.

import type { InputOf, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	CheckRow,
	ErrorLine,
	type MakeProps,
	PickRow,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { LocationPicker } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import {
	type ConfigPatch,
	DAY_MINUTES,
	DEFAULT_DAYS,
	DEFAULT_NIGHTLY_AT,
	type DreamConfig,
	type NotesKind,
} from "./contract.ts";
import { messages } from "./messages.ts";

export const SETTINGS_READ = ["config"] as const;

const STEP_MINUTES = 30;
const DAY_CHOICES = [1, 3, 7, 14, 30];

/** What a row changes: one field. */
type Change = Omit<ConfigPatch, "location"> & { readonly location?: Location };

export function NotesMake({ workspace, onState, blocked, prefill }: MakeProps<InputOf<typeof NotesKind>>) {
	const { t } = useMessages(messages);
	const [config, setConfig] = useState<DreamConfig>(() => ({
		location: null,
		nightly: prefill?.nightly ?? false,
		nightlyAt: prefill?.nightlyAt ?? DEFAULT_NIGHTLY_AT,
		days: prefill?.days ?? DEFAULT_DAYS,
		model: prefill?.model ?? null,
	}));
	useMakeState(onState, () => {
		const { location, ...rest } = config;
		if (location === null) return { kind: "missing", line: t("folderMissing"), name: t("kindTitle") };
		return { kind: "ready", input: { location, ...rest }, name: t("kindTitle") };
	}, [config, t]);
	return (
		<div data-dream-make="" inert={blocked}>
			<ConfigRows
				config={config}
				onChange={(change) => setConfig((now) => ({ ...now, ...change }) as DreamConfig)}
				Row={CheckRow}
				workspace={workspace}
			/>
		</div>
	);
}

export function NotesSettings({
	workspace,
	held,
	readOnly,
}: ThingSettingsProps<typeof NotesKind, typeof SETTINGS_READ>) {
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	return (
		<div data-dream-settings={edit === undefined ? "read-only" : ""}>
			<ConfigRows
				config={held.data.config}
				onChange={
					edit === undefined ? undefined : (change) => void action.overlap((ctx) => edit.configure(change, ctx))
				}
				Row={SwitchRow}
				workspace={workspace}
			/>
			<ErrorLine text={action.error} />
		</div>
	);
}

function ConfigRows({
	workspace,
	config,
	onChange,
	Row,
}: {
	readonly workspace: WorkspaceId;
	readonly config: DreamConfig;
	readonly onChange: ((change: Change) => void) | undefined;
	readonly Row: typeof CheckRow;
}) {
	const { t } = useMessages(messages);
	const held = useSessionModels(workspace, "new");
	const times = timesWith(config.nightlyAt);
	const days = DAY_CHOICES.includes(config.days) ? DAY_CHOICES : [...DAY_CHOICES, config.days].sort((a, b) => a - b);
	return (
		<>
			<RowNote>{t("settingsNote")}</RowNote>
			<RowList>
				<ValueRow
					control={
						<LocationPicker
							empty={messages.message("chooseFolder")}
							look="row"
							onChange={onChange === undefined ? undefined : (location) => onChange({ location })}
							value={config.location}
							workspace={workspace}
						/>
					}
					label={t("folder")}
				/>
				<Row
					checked={config.nightly}
					data={{ "data-dream-nightly": String(config.nightly) }}
					description={t("nightlyNote")}
					label={t("nightly")}
					onChange={onChange === undefined ? undefined : (nightly) => onChange({ nightly })}
				/>
				{config.nightly && (
					<PickRow
						data={{ "data-dream-nightly-at": String(config.nightlyAt) }}
						description={t("nightlyAtNote")}
						label={t("nightlyAt")}
						onPick={onChange === undefined ? undefined : (at) => onChange({ nightlyAt: Number(at) })}
						options={times.map((at) => ({ value: String(at), label: clockOf(at) }))}
						presentation="dropdown"
						value={String(config.nightlyAt)}
					/>
				)}
				<PickRow
					data={{ "data-dream-days": String(config.days) }}
					label={t("days")}
					onPick={onChange === undefined ? undefined : (count) => onChange({ days: Number(count) })}
					options={days.map((count) => ({ value: String(count), label: t("dayCount", count) }))}
					presentation="dropdown"
					value={String(config.days)}
				/>
				<ModelPicker
					models={held.kind === "ready" ? held.rows : undefined}
					onChange={onChange === undefined ? undefined : (model) => onChange({ model })}
					onNone={onChange === undefined ? undefined : () => onChange({ model: null })}
					value={config.model}
					variant="rows"
				/>
			</RowList>
			{config.model === null && <RowNote>{t("modelNote")}</RowNote>}
		</>
	);
}

/** The times offered: every half hour, and the one set. */
function timesWith(chosen: number): number[] {
	const times = Array.from({ length: DAY_MINUTES / STEP_MINUTES }, (_, at) => at * STEP_MINUTES);
	return times.includes(chosen) ? times : [...times, chosen].sort((a, b) => a - b);
}

/** A time of the server's clock as `HH:MM`: it names no moment, so the reader's time zone plays no part. */
function clockOf(minutes: number): string {
	return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
