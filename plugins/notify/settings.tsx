// A notification channel's Settings part and its make form. Every control writes its own field at once; Pushover's keys
// are typed, saved together and never shown again.

import { Button, Stack } from "@earendil-works/elanor-react";
import {
	ActionRow,
	ErrorLine,
	InputRow,
	type MakeProps,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import type {
	ChannelChange,
	ChannelSettings,
	Delivery,
	Priority,
	PushId,
	PushInput,
	PushKind,
	Service,
} from "./contract.ts";
import { type DeviceProblem, deviceLabel, subscribeDevice } from "./device.ts";
import { messages } from "./messages.ts";

/** This plugin's words in the reader's language, and that language. */
function useWords() {
	return useMessages(messages);
}
type Words = ReturnType<typeof useWords>;

const SERVICES = ["pushover", "ntfy", "webpush", "webhook"] as const satisfies readonly Service[];
const SERVICE_LABELS = {
	pushover: "servicePushover",
	ntfy: "serviceNtfy",
	webpush: "serviceWebpush",
	webhook: "serviceWebhook",
} as const satisfies Record<Service, string>;
const MAKE_NOTES = {
	pushover: "makePushoverNote",
	ntfy: "makeNtfyNote",
	webpush: "makeWebpushNote",
	webhook: "makeUrlNote",
} as const satisfies Record<Service, string>;
const PRIORITY_LABELS = { low: "minLow", normal: "minNormal", high: "minHigh" } as const satisfies Record<
	Priority,
	string
>;

/** Every half hour of a day, `HH:MM`. */
const HALF_HOURS = Array.from(
	{ length: 48 },
	(_, half) => `${String(Math.floor(half / 2)).padStart(2, "0")}:${half % 2 === 0 ? "00" : "30"}`,
);

/** How short a run is skipped, in seconds, and how often a waiting session reminds, in minutes: what is offered. */
const MIN_RUNS = [0, 30, 60, 300, 900];
const REMINDERS = [0, 5, 15, 30, 60];

/** What the Settings part reads. */
export const SETTINGS_READ = ["service", "destination", "ready", "keySaved", "settings", "last"] as const;
type Props = ThingSettingsProps<typeof PushKind, typeof SETTINGS_READ>;
type Edit = NonNullable<Props["held"]["can"]["edit"]>;

/** Whether `text` may be the address `service` posts to, as far as the page can tell; the server decides. */
function looksRight(service: "ntfy" | "webhook", text: string): boolean {
	const address = text.trim();
	if (!/^https?:\/\/[^\s/]/.test(address) || !URL.canParse(address)) return false;
	return service === "webhook" || new URL(address).pathname.length > 1;
}

export function PushMake({ onState, prefill }: MakeProps<PushInput>) {
	const { t } = useWords();
	const [service, setService] = useState<Service>(prefill?.service ?? "pushover");
	const [url, setUrl] = useState(prefill?.url ?? "");
	const addressed = service === "webhook" || service === "ntfy";
	useMakeState(onState, () => {
		const name = t(SERVICE_LABELS[service]);
		if (!addressed) return { kind: "ready", input: { service }, name };
		if (!looksRight(service, url)) {
			return { kind: "missing", line: t(service === "ntfy" ? "makeTopicMissing" : "makeUrlMissing"), name };
		}
		// A topic's name is as good as its key: the channel is not called by it.
		const called = service === "ntfy" ? name : t("webhookTo", new URL(url.trim()).host);
		return { kind: "ready", input: { service, url: url.trim() }, name: called };
	}, [service, addressed, url, t]);
	return (
		<Stack align="stretch" data-notify-make="" gap="small">
			<RowNote>{t("makeNote")}</RowNote>
			<RowList>
				<PickRow
					data={{ "data-notify-service": service }}
					label={t("makeService")}
					onPick={setService}
					options={SERVICES.map((value) => ({ value, label: t(SERVICE_LABELS[value]) }))}
					presentation="dropdown"
					value={service}
				/>
				{addressed ? (
					<InputRow
						data={{ "data-notify-url": "" }}
						label={t(service === "ntfy" ? "makeTopic" : "makeUrl")}
						onChange={setUrl}
						placeholder={service === "ntfy" ? "https://ntfy.sh/my-topic" : "https://example.com/hook"}
						value={url}
					/>
				) : null}
			</RowList>
			<RowNote>{t(MAKE_NOTES[service])}</RowNote>
		</Stack>
	);
}

/** The line under a channel's name: whether it can send. */
export function PushStatus({ held }: ThingSettingsProps<typeof PushKind, readonly ["service", "ready"]>) {
	const { t } = useWords();
	const { service, ready } = held.data;
	return (
		<span data-notify-status={ready ? "ready" : "needs"}>
			{t(ready ? "statusReady" : service === "webpush" ? "statusNeedsDevice" : "statusNeedsKeys")}
		</span>
	);
}

export function PushSettings({ thing, held, readOnly }: Props) {
	const words = useWords();
	const { t } = words;
	const { service, destination, ready, keySaved, settings, last } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const address = useWatch(held.can.edit?.address);
	const testing = useAction(held);
	const [tested, setTested] = useState<Delivery>();
	const test = async (channel: Edit) => {
		setTested(undefined);
		const result = await testing.run((ctx) => channel.test({}, ctx));
		if (result.kind === "done") setTested(result.value);
	};
	return (
		<Stack align="stretch" data-notify-settings={service} gap="small">
			<RowList>
				<ValueRow
					data={{ "data-notify-destination": "" }}
					label={t(service === "webhook" || service === "ntfy" ? "address" : "destination")}
					value={address === undefined || address === "" ? destination : address}
				/>
				<ValueRow data={{ "data-notify-last": last?.outcome }} label={t("last")} value={lastLine(last, words)} />
				{edit === undefined ? null : (
					<ActionRow
						data={{ "data-notify-test": "" }}
						disabled={!ready || testing.pending}
						label={t(testing.pending ? "testing" : "test")}
						onChoose={() => void test(edit)}
					/>
				)}
			</RowList>
			{tested === undefined ? null : (
				<div aria-live="polite">
					<RowNote data={{ "data-notify-tested": tested.outcome }}>
						{tested.outcome === "sent" ? t("testSent") : t("testFailed", outcomeLine(tested, words))}
					</RowNote>
				</div>
			)}
			<ErrorLine text={testing.error} />
			{service === "pushover" && edit !== undefined ? <PushoverKeys edit={edit} held={held} ready={ready} /> : null}
			{(service === "ntfy" || service === "webhook") && edit !== undefined ? (
				<OptionalSecret edit={edit} held={held} saved={keySaved} service={service} />
			) : null}
			{service === "webpush" && held.can.edit !== undefined ? (
				<Devices channel={held.can.edit} edit={edit} held={held} thing={thing} />
			) : null}
			<Rules edit={edit} held={held} settings={settings} />
		</Stack>
	);
}

function outcomeLine({ outcome, status }: Delivery, { t }: Words): string {
	switch (outcome) {
		case "sent":
			return t("outcomeSent");
		case "refused":
			return t("outcomeRefused", String(status ?? ""));
		case "unreachable":
			return t("outcomeUnreachable");
		case "not-set-up":
			return t("outcomeNotSetUp");
		case "blocked":
			return t("outcomeBlocked");
	}
}

function lastLine(last: Delivery | null, words: Words): string {
	const { t, locale } = words;
	if (last === null) return t("lastNever");
	const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(last.at);
	return last.outcome === "sent" ? t("lastSent", when) : t("lastFailed", outcomeLine(last, words), when);
}

function PushoverKeys({ edit, held, ready }: { edit: Edit; held: Props["held"]; ready: boolean }) {
	const { t } = useWords();
	const [open, setOpen] = useState(false);
	const [token, setToken] = useState("");
	const [user, setUser] = useState("");
	const saving = useAction(held);
	const typed = token.trim() !== "" && user.trim() !== "";
	const close = () => {
		setOpen(false);
		setToken("");
		setUser("");
	};
	const save = async () => {
		if (!typed) return;
		const result = await saving.run((ctx) => edit.setKeys({ token: token.trim(), user: user.trim() }, ctx));
		if (result.kind === "done") close();
	};
	return (
		<Stack align="stretch" data-notify-keys={ready ? "saved" : "missing"} gap="small">
			<RowHeading>{t("keysHeading")}</RowHeading>
			<RowNote>{t("keysNote")}</RowNote>
			{ready && !open ? (
				<RowList>
					<ValueRow label={t("keysState")} value={t("keysSaved")} />
					<ActionRow
						data={{ "data-notify-keys-replace": "" }}
						label={t("replaceKeys")}
						onChoose={() => setOpen(true)}
					/>
				</RowList>
			) : (
				<>
					<RowList>
						<InputRow
							data={{ "data-notify-token": "" }}
							label={t("appToken")}
							onChange={setToken}
							onSubmit={() => void save()}
							secret
							value={token}
						/>
						<InputRow
							data={{ "data-notify-user": "" }}
							label={t("userKey")}
							onChange={setUser}
							onSubmit={() => void save()}
							secret
							value={user}
						/>
					</RowList>
					<Stack align="end">
						<Stack direction="row" gap="small">
							<Button
								data-notify-keys-save=""
								disabled={!typed}
								onClick={() => void save()}
								pending={saving.pending}
							>
								{t("saveKeys")}
							</Button>
							{ready ? (
								<Button onClick={close} hierarchy="secondary">
									{t("cancel")}
								</Button>
							) : null}
						</Stack>
					</Stack>
				</>
			)}
			<ErrorLine text={saving.error} />
		</Stack>
	);
}

const SECRET_WORDS = {
	ntfy: { heading: "tokenHeading", note: "tokenNote", add: "tokenAdd" },
	webhook: { heading: "secretHeading", note: "secretNote", add: "secretAdd" },
} as const;

/** An ntfy topic's access token or a webhook's signing secret: neither has to be there. */
function OptionalSecret({
	service,
	saved,
	edit,
	held,
}: {
	service: keyof typeof SECRET_WORDS;
	saved: boolean;
	edit: Edit;
	held: Props["held"];
}) {
	const { t } = useWords();
	const saving = useAction(held);
	const [open, setOpen] = useState(false);
	const [token, setToken] = useState("");
	const { heading, note, add } = SECRET_WORDS[service];
	const close = () => {
		setOpen(false);
		setToken("");
	};
	const save = async (value: string) => {
		const result = await saving.run((ctx) => edit.setKeys({ token: value }, ctx));
		if (result.kind === "done") close();
	};
	const typed = token.trim() !== "";
	return (
		<Stack align="stretch" data-notify-secret={saved ? "saved" : "none"} gap="small">
			<RowHeading>{t(heading)}</RowHeading>
			<RowNote>{t(note)}</RowNote>
			{open ? (
				<>
					<RowList>
						<InputRow
							data={{ "data-notify-secret-input": "" }}
							label={t(heading)}
							onChange={setToken}
							onSubmit={() => {
								if (typed) void save(token);
							}}
							secret
							value={token}
						/>
					</RowList>
					<Stack align="end">
						<Stack direction="row" gap="small">
							<Button disabled={!typed} onClick={() => void save(token)} pending={saving.pending}>
								{t("save")}
							</Button>
							<Button hierarchy="secondary" onClick={close}>
								{t("cancel")}
							</Button>
						</Stack>
					</Stack>
				</>
			) : (
				<RowList>
					{saved ? <ValueRow label={t(heading)} value={t("keysSaved")} /> : null}
					<ActionRow label={t(saved ? "replace" : add)} onChoose={() => setOpen(true)} />
					{saved ? (
						<ActionRow disabled={saving.pending} label={t("remove")} onChoose={() => void save("")} />
					) : null}
				</RowList>
			)}
			<ErrorLine text={saving.error} />
		</Stack>
	);
}

/** The channel's devices; `edit` is missing where the screen only shows them. */
function Devices({
	thing,
	channel,
	edit,
	held,
}: {
	thing: PushId;
	channel: Edit;
	edit: Edit | undefined;
	held: Props["held"];
}) {
	const { t, locale } = useWords();
	const devices = useWatch(channel.devices);
	const vapidKey = useWatch(channel.vapidKey);
	const action = useAction(held);
	const [problem, setProblem] = useState<DeviceProblem>();
	const add = (to: Edit, key: string) =>
		action.run(async (ctx) => {
			setProblem(undefined);
			const answer = await subscribeDevice(thing, key);
			if (answer.kind === "problem") return setProblem(answer.problem);
			await to.addDevice({ label: deviceLabel(navigator.userAgent), subscription: answer.subscription }, ctx);
		});
	return (
		<Stack align="stretch" data-notify-devices={devices?.length} gap="small">
			<RowHeading>{t("devicesHeading")}</RowHeading>
			<RowNote>{t("devicesNote")}</RowNote>
			<RowList>
				{devices?.length === 0 ? <ValueRow label={t("devicesNone")} /> : null}
				{devices?.map(({ id, label, addedAt }) => (
					<ValueRow
						control={
							edit === undefined ? undefined : (
								<Button
									aria-label={`${t("removeDevice")}: ${label}`}
									data-notify-device-remove={id}
									disabled={action.pending}
									onClick={() => void action.run((ctx) => edit.removeDevice({ id }, ctx))}
									hierarchy="secondary"
								>
									{t("removeDevice")}
								</Button>
							)
						}
						data={{ "data-notify-device": id }}
						description={new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(addedAt)}
						key={id}
						label={label}
					/>
				))}
				{edit === undefined || vapidKey === undefined ? null : (
					<ActionRow
						data={{ "data-notify-device-add": "" }}
						disabled={action.pending}
						label={t(action.pending ? "addingDevice" : "addDevice")}
						onChoose={() => void add(edit, vapidKey)}
					/>
				)}
			</RowList>
			<ErrorLine text={action.error ?? (problem === undefined ? undefined : t(problem))} />
		</Stack>
	);
}

/** What the channel sends and holds back, written a field at a time where `edit` is given. */
function Rules({ settings, edit, held }: { settings: ChannelSettings; edit: Edit | undefined; held: Props["held"] }) {
	const { t } = useWords();
	const action = useAction(held);
	const { quiet } = settings;
	const here = useMemo(() => new Intl.DateTimeFormat().resolvedOptions().timeZone, []);
	const change = edit && ((next: ChannelChange) => void action.run((ctx) => edit.configure(next, ctx)));
	const changeQuiet = change && ((next: Partial<typeof quiet>) => change({ quiet: { ...quiet, ...next } }));
	const flag = (key: "completed" | "failed" | "needsYou" | "nudges" | "skipViewing", label: string, note?: string) => (
		<SwitchRow
			checked={settings[key]}
			data={{ "data-notify-rule": key }}
			description={note}
			disabled={action.pending}
			label={label}
			{...(change === undefined ? {} : { onChange: (on: boolean) => change({ [key]: on }) })}
		/>
	);
	const pick = (
		key: "minRunSeconds" | "remindMinutes",
		offered: readonly number[],
		label: string,
		note: string | undefined,
		says: (value: number) => string,
	) => (
		<PickRow
			data={{ "data-notify-rule": key }}
			description={note}
			label={label}
			options={[...new Set([...offered, settings[key]])]
				.sort((a, b) => a - b)
				.map((value) => ({ value: String(value), label: says(value) }))}
			presentation="dropdown"
			value={String(settings[key])}
			{...(change === undefined ? {} : { onPick: (value: string) => change({ [key]: Number(value) }) })}
		/>
	);
	const time = (key: "start" | "end", label: string) => (
		<PickRow
			data={{ "data-notify-quiet": key }}
			label={label}
			options={[...new Set([...HALF_HOURS, quiet[key]])].sort().map((value) => ({ value, label: value }))}
			presentation="dropdown"
			value={quiet[key]}
			{...(changeQuiet === undefined ? {} : { onPick: (value: string) => changeQuiet({ [key]: value }) })}
		/>
	);
	return (
		<>
			<RowHeading>{t("triggersHeading")}</RowHeading>
			<RowList>
				{flag("completed", t("onCompleted"))}
				{flag("failed", t("onFailed"))}
				{flag("needsYou", t("onNeedsYou"), t("onNeedsYouNote"))}
				{settings.needsYou
					? pick("remindMinutes", REMINDERS, t("remind"), t("remindNote"), (minutes) =>
							minutes === 0
								? t("remindOff")
								: minutes === 60
									? t("remindHourly")
									: t("remindEvery", String(minutes)),
						)
					: null}
				{flag("nudges", t("onNudge"))}
			</RowList>
			<RowHeading>{t("filtersHeading")}</RowHeading>
			<RowList>
				<PickRow
					data={{ "data-notify-priority": settings.minPriority }}
					label={t("minPriority")}
					options={(["low", "normal", "high"] as const).map((value) => ({
						value,
						label: t(PRIORITY_LABELS[value]),
					}))}
					presentation="dropdown"
					value={settings.minPriority}
					{...(change === undefined ? {} : { onPick: (minPriority: Priority) => change({ minPriority }) })}
				/>
				{pick("minRunSeconds", MIN_RUNS, t("minRun"), undefined, (seconds) =>
					seconds === 0
						? t("minRunOff")
						: seconds < 60
							? t("minRunSeconds", String(seconds))
							: seconds === 60
								? t("minRunMinute")
								: t("minRunMinutes", String(Math.round(seconds / 60))),
				)}
				{flag("skipViewing", t("skipViewing"), t("skipViewingNote"))}
				<SwitchRow
					checked={quiet.on}
					data={{ "data-notify-quiet": "on" }}
					disabled={action.pending}
					label={t("quiet")}
					{...(changeQuiet === undefined
						? {}
						: // Hours are the person's own: turned on, they are read on this device's clock.
							{ onChange: (on: boolean) => changeQuiet(on ? { on, timeZone: here } : { on }) })}
				/>
				{quiet.on ? (
					<>
						{time("start", t("quietStart"))}
						{time("end", t("quietEnd"))}
						<ValueRow data={{ "data-notify-quiet": "zone" }} label={t("quietZone")} value={quiet.timeZone} />
						{changeQuiet !== undefined && quiet.timeZone !== here ? (
							<ActionRow
								data={{ "data-notify-quiet": "zone-here" }}
								disabled={action.pending}
								label={t("quietZoneHere", here)}
								onChoose={() => changeQuiet({ timeZone: here })}
							/>
						) : null}
						<SwitchRow
							checked={quiet.highPasses}
							data={{ "data-notify-quiet": "high" }}
							description={t("quietPassNote")}
							disabled={action.pending}
							label={t("quietPass")}
							{...(changeQuiet === undefined
								? {}
								: { onChange: (highPasses: boolean) => changeQuiet({ highPasses }) })}
						/>
						<SwitchRow
							checked={quiet.summary}
							data={{ "data-notify-quiet": "summary" }}
							description={t("quietSummaryNote")}
							disabled={action.pending}
							label={t("quietSummary")}
							{...(changeQuiet === undefined
								? {}
								: { onChange: (summary: boolean) => changeQuiet({ summary }) })}
						/>
					</>
				) : null}
			</RowList>
			<ErrorLine text={action.error} />
		</>
	);
}
