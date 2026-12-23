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

const SERVICES = ["pushover", "webpush", "webhook"] as const satisfies readonly Service[];
const SERVICE_LABELS = {
	pushover: "servicePushover",
	webpush: "serviceWebpush",
	webhook: "serviceWebhook",
} as const satisfies Record<Service, string>;
const MAKE_NOTES = {
	pushover: "makePushoverNote",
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

/** What the Settings part reads. */
export const SETTINGS_READ = ["service", "destination", "ready", "settings", "last"] as const;
type Props = ThingSettingsProps<typeof PushKind, typeof SETTINGS_READ>;
type Edit = NonNullable<Props["held"]["can"]["edit"]>;

/** Whether `text` may be a webhook's address, as far as the page can tell; the server decides. */
function looksLikeWebhook(text: string): boolean {
	return /^https?:\/\/[^\s/]/.test(text.trim()) && URL.canParse(text.trim());
}

export function PushMake({ onState, prefill }: MakeProps<PushInput>) {
	const { t } = useWords();
	const [service, setService] = useState<Service>(prefill?.service ?? "pushover");
	const [url, setUrl] = useState(prefill?.url ?? "");
	useMakeState(onState, () => {
		if (service !== "webhook") return { kind: "ready", input: { service }, name: t(SERVICE_LABELS[service]) };
		if (!looksLikeWebhook(url)) {
			return { kind: "missing", line: t("makeUrlMissing"), name: t("serviceWebhook") };
		}
		return { kind: "ready", input: { service, url: url.trim() }, name: new URL(url.trim()).host };
	}, [service, url, t]);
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
				{service === "webhook" ? (
					<InputRow
						data={{ "data-notify-url": "" }}
						label={t("makeUrl")}
						onChange={setUrl}
						placeholder="https://example.com/hook"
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
	const { service, destination, ready, settings, last } = held.data;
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
					label={t(service === "webhook" ? "address" : "destination")}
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
				{flag("skipViewing", t("skipViewing"), t("skipViewingNote"))}
				<SwitchRow
					checked={quiet.on}
					data={{ "data-notify-quiet": "on" }}
					description={t("quietNote")}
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
					</>
				) : null}
			</RowList>
			<ErrorLine text={action.error} />
		</>
	);
}
