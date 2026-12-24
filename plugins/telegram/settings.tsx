// The bot's Settings part: how it stands, its token, who may write to it and which chat talks to which session. It is
// the kind's only face. With Read alone, or shown where it is read only, it says all of it and offers nothing; the
// token is a field for a new one, never a value.

import { Button, Stack } from "@earendil-works/elanor-react";
import { type Context, PI_WORKSPACE, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Access,
	ActionRow,
	CheckRow,
	ChoiceRow,
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	RowSheet,
	SearchField,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useRolePlaces,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import type { Allowed, BotProblem, BotStatus, Link, LinkProblem, Refused, SeenChat, TelegramBot } from "./contract.ts";
import { TelegramIcon } from "./icon.tsx";
import { messages } from "./messages.ts";

/** What the part reads: its registration's `read` (`web.tsx`). */
export const SETTINGS_READ = ["status", "allowed", "refused", "links", "seen"] as const;

/** The bot as Edit gives it. */
type Editing = Access<typeof TelegramBot.contract, "edit">;

/** The Settings part: see the file's head. */
export function BotSettings({ held, readOnly }: ThingSettingsProps<typeof TelegramBot, typeof SETTINGS_READ>) {
	const { status, allowed, refused, links, seen } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	return (
		<Stack align="stretch" data-telegram-settings={edit === undefined ? "read" : "edit"} gap="medium">
			<Status edit={edit} status={status} />
			{edit === undefined ? null : <Token edit={edit} status={status} />}
			<WhoMayWrite allowed={allowed} edit={edit} />
			{refused.length === 0 ? null : <RefusedLately edit={edit} refused={refused} />}
			<Links allowed={allowed} edit={edit} links={links} seen={seen} status={status} />
		</Stack>
	);
}

const STATES = {
	new: "stateNew",
	off: "stateOff",
	connecting: "stateConnecting",
	listening: "stateListening",
	failing: "stateFailing",
} as const;

const BOT_WORDS = {
	unauthorized: "problemUnauthorized",
	conflict: "problemConflict",
	network: "problemNetwork",
	"token-lost": "problemTokenLost",
	archived: "problemArchived",
	failed: "problemFailed",
} as const satisfies Record<BotProblem, string>;

const LINK_WORDS = {
	"chat-refused": "linkChatRefused",
	"no-access": "linkNoAccess",
	"session-unavailable": "linkSessionUnavailable",
	failed: "linkFailed",
} as const satisfies Record<LinkProblem, string>;

/** How the bot stands, and its switch. */
function Status({ status, edit }: { readonly status: BotStatus; readonly edit: Editing | undefined }) {
	const { t } = useMessages(messages);
	const action = useAction(edit);
	return (
		<section>
			<RowList>
				<ValueRow
					data={{ "data-telegram-state": status.state }}
					label={t("stateLabel")}
					value={t(STATES[status.state])}
				/>
				{status.username === null ? null : <ValueRow label={t("botLabel")} value={`@${status.username}`} />}
				{edit === undefined || status.state === "new" ? null : (
					<SwitchRow
						checked={status.enabled}
						data={{ "data-telegram-enabled": "" }}
						description={t("enableNote")}
						disabled={action.pending}
						label={t("enableLabel")}
						onChange={(enabled) => action.run((ctx) => edit.setEnabled({ enabled }, ctx))}
					/>
				)}
			</RowList>
			<ErrorLine text={action.error ?? (status.problem === null ? undefined : t(BOT_WORDS[status.problem]))} />
		</section>
	);
}

/** The token's field: open while the bot has none, else behind Replace. */
function Token({ status, edit }: { readonly status: BotStatus; readonly edit: Editing }) {
	const { t } = useMessages(messages);
	const saving = useAction(edit);
	const removing = useAction(edit);
	const [token, setToken] = useState("");
	const [step, setStep] = useState<"replace" | "remove">();
	const none = status.state === "new";
	const typing = none || step === "replace";
	const done = () => {
		setToken("");
		setStep(undefined);
	};
	const save = async () => {
		if (token.trim() === "") return;
		const saved = await saving.run((ctx) => edit.setToken({ token: token.trim() }, ctx));
		if (saved.kind === "done") done();
	};
	return (
		<section data-telegram-token="">
			<RowHeading>{t("tokenHeading")}</RowHeading>
			{typing ? <RowNote>{t("tokenNote")}</RowNote> : null}
			<Stack align="stretch" gap="small">
				<RowList>
					{typing ? (
						<InputRow
							data={{ "data-telegram-token-field": "" }}
							label={t("tokenLabel")}
							onChange={setToken}
							onSubmit={save}
							placeholder={t("tokenPlaceholder")}
							secret
							value={token}
						/>
					) : (
						<ValueRow label={t("tokenLabel")} value={t("tokenSaved")} />
					)}
				</RowList>
				<ErrorLine text={saving.error ?? removing.error} />
				<Stack direction="row" gap="small" wrap="wrap">
					{typing ? (
						<Button
							data-telegram-token-save=""
							disabled={token.trim() === ""}
							onClick={save}
							pending={saving.pending}
						>
							{t("tokenSave")}
						</Button>
					) : step === undefined ? (
						<>
							<Button hierarchy="secondary" onClick={() => setStep("replace")}>
								{t("tokenReplace")}
							</Button>
							<Button hierarchy="tertiary" onClick={() => setStep("remove")}>
								{t("tokenRemove")}
							</Button>
						</>
					) : (
						<Button
							data-telegram-token-remove=""
							onClick={async () => {
								const removed = await removing.run((ctx) => edit.clearToken(ctx));
								if (removed.kind === "done") done();
							}}
							pending={removing.pending}
							semantic="negative"
						>
							{t("tokenRemoveConfirm")}
						</Button>
					)}
					{step === undefined ? null : (
						<Button hierarchy="tertiary" onClick={done}>
							{t("cancel")}
						</Button>
					)}
				</Stack>
			</Stack>
		</section>
	);
}

/** The allowed users and groups. */
function WhoMayWrite({ allowed, edit }: { readonly allowed: readonly Allowed[]; readonly edit: Editing | undefined }) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState(false);
	return (
		<section data-telegram-allowed="">
			<RowHeading>{t("allowedHeading")}</RowHeading>
			<RowNote>{t("allowedNote")}</RowNote>
			{allowed.length === 0 ? <RowNote>{t("allowedNone")}</RowNote> : null}
			<RowList>
				{allowed.map(({ id, label }) => (
					<PressRow
						act={(ctx) => edit?.disallow({ id }, ctx)}
						description={id < 0 ? t("allowedGroup", String(id)) : String(id)}
						edit={edit}
						key={id}
						label={label}
						press={t("remove")}
						pressLabel={t("removeAllowed", label)}
					/>
				))}
				{edit === undefined ? null : (
					<ActionRow
						data={{ "data-telegram-allow": "" }}
						label={t("allowAction")}
						onChoose={() => setAdding(true)}
					/>
				)}
			</RowList>
			{adding && edit !== undefined ? <AllowSheet edit={edit} onClose={() => setAdding(false)} /> : null}
		</section>
	);
}

/** A row about one id or chat with its one button, its refusal below. */
function PressRow({
	label,
	description,
	edit,
	press,
	pressLabel,
	act,
}: {
	readonly label: string;
	readonly description: string;
	readonly edit: Editing | undefined;
	readonly press: string;
	readonly pressLabel: string;
	readonly act: (ctx: Context) => unknown;
}) {
	const action = useAction(edit);
	return (
		<>
			<ValueRow
				control={
					edit === undefined ? undefined : (
						<Button
							aria-label={pressLabel}
							hierarchy="tertiary"
							onClick={() => action.run((ctx) => act(ctx))}
							pending={action.pending}
						>
							{press}
						</Button>
					)
				}
				description={description}
				label={label}
			/>
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}

/** An id typed by hand: a person's from @userinfobot or the like, a group's from the bot's own `/id`. */
function AllowSheet({ edit, onClose }: { readonly edit: Editing; readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const action = useAction(edit);
	const [typed, setTyped] = useState("");
	const [label, setLabel] = useState("");
	const [submitted, setSubmitted] = useState(false);
	const id = idOf(typed);
	return (
		<RowSheet
			data={{ "data-telegram-allow-sheet": "" }}
			Icon={TelegramIcon}
			line={null}
			onClose={onClose}
			title={t("allowAction")}
		>
			{({ close }) => {
				const submit = async () => {
					setSubmitted(true);
					if (id === undefined || action.pending) return;
					const allowed = await action.run((ctx) => edit.allow({ id, label: label.trim().slice(0, 200) }, ctx));
					if (allowed.kind === "done") close();
				};
				return (
					<Stack align="stretch" gap="medium">
						<RowList>
							<InputRow
								autoFocus
								data={{ "data-telegram-allow-id": "" }}
								label={t("allowId")}
								onChange={setTyped}
								onSubmit={submit}
								placeholder="123456789"
								value={typed}
							/>
							<InputRow
								data={{ "data-telegram-allow-label": "" }}
								label={t("allowLabel")}
								onChange={setLabel}
								onSubmit={submit}
								placeholder={t("allowLabelPlaceholder")}
								value={label}
							/>
						</RowList>
						<ErrorLine text={action.error ?? (submitted && id === undefined ? t("badId") : undefined)} />
						<Stack align="end">
							<Button data-telegram-allow-save="" onClick={submit} pending={action.pending}>
								{t("allowSave")}
							</Button>
						</Stack>
					</Stack>
				);
			}}
		</RowSheet>
	);
}

/** `text` as a Telegram id. */
function idOf(text: string): number | undefined {
	if (!/^-?[1-9][0-9]{0,15}$/.test(text.trim())) return undefined;
	const id = Number(text.trim());
	return Number.isSafeInteger(id) ? id : undefined;
}

/** Who wrote and wasn't heard, each a press from the list above. */
function RefusedLately({
	refused,
	edit,
}: {
	readonly refused: readonly Refused[];
	readonly edit: Editing | undefined;
}) {
	const { t } = useMessages(messages);
	const clearing = useAction(edit);
	return (
		<section data-telegram-refused="">
			<RowHeading>{t("refusedHeading")}</RowHeading>
			<RowNote>{t("refusedNote")}</RowNote>
			<RowList>
				{refused.map(({ id, label, chat }) => (
					<PressRow
						act={(ctx) => edit?.allow({ id, label }, ctx)}
						description={t("refusedIn", String(id), chat)}
						edit={edit}
						key={id}
						label={label}
						press={t("allow")}
						pressLabel={t("allowRefused", label)}
					/>
				))}
				{edit === undefined ? null : (
					<ActionRow label={t("clearRefused")} onChoose={() => clearing.run((ctx) => edit.clearRefused(ctx))} />
				)}
			</RowList>
			<ErrorLine text={clearing.error} />
		</section>
	);
}

/** Every session the reader has a role in, by id. */
function useSessions(): ReadonlyMap<WorkspaceId, string> {
	const places = useRolePlaces(PI_WORKSPACE, EVERYWHERE);
	const rows = places.kind === "ready" ? places.rows : undefined;
	return useMemo(
		() =>
			new Map(
				(rows ?? [])
					.filter(({ kind }) => kind === SessionWorkspace.name)
					.sort((a, b) => (b.activity?.touchedAt ?? 0) - (a.activity?.touchedAt ?? 0))
					.map(({ workspace, name }) => [workspace, name]),
			),
		[rows],
	);
}
const EVERYWHERE = {} as const;

/** The linked chats, and those an allowed person wrote in that aren't. */
function Links({
	allowed,
	links,
	seen,
	status,
	edit,
}: {
	readonly allowed: readonly Allowed[];
	readonly links: readonly Link[];
	readonly seen: readonly SeenChat[];
	readonly status: BotStatus;
	readonly edit: Editing | undefined;
}) {
	const { t } = useMessages(messages);
	const sessions = useSessions();
	const [linking, setLinking] = useState<SeenChat>();
	// As `hears` in `store.ts` has it.
	const heard = (chat: number) => (chat < 0 ? allowed.length > 0 : allowed.some(({ id }) => id === chat));
	return (
		<>
			<section data-telegram-links="">
				<RowHeading>{t("linksHeading")}</RowHeading>
				<RowNote>{links.length === 0 && seen.length === 0 ? t("linksNone") : t("linksNote")}</RowNote>
				<RowList>
					{links.map(({ chat, topic, title, session, problem }) => (
						<PressRow
							act={(ctx) => edit?.unlink({ chat, topic }, ctx)}
							description={[
								sessions.get(session) ?? t("sessionUnknown"),
								...(heard(chat) ? [] : [t("linkNotAllowed")]),
								...(problem === null ? [] : [t(LINK_WORDS[problem])]),
							].join(" · ")}
							edit={edit}
							key={`${chat} ${topic}`}
							label={title}
							press={t("unlink")}
							pressLabel={t("unlinkChat", title)}
						/>
					))}
				</RowList>
			</section>
			{seen.length === 0 ? null : (
				<section data-telegram-seen="">
					<RowHeading>{t("seenHeading")}</RowHeading>
					<RowList>
						{seen.map((chat) => (
							<ValueRow
								control={
									edit === undefined || status.state === "new" ? undefined : (
										<Button
											aria-label={t("linkChat", chat.title)}
											hierarchy="secondary"
											onClick={() => setLinking(chat)}
										>
											{t("link")}
										</Button>
									)
								}
								description={chat.topic === 0 ? String(chat.chat) : `${chat.chat} · ${chat.topic}`}
								key={`${chat.chat} ${chat.topic}`}
								label={chat.title}
							/>
						))}
					</RowList>
				</section>
			)}
			{linking !== undefined && edit !== undefined ? (
				<LinkSheet chat={linking} edit={edit} onClose={() => setLinking(undefined)} sessions={sessions} />
			) : null}
		</>
	);
}

/** The session a chat is linked to, picked among the reader's, newest first. */
function LinkSheet({
	chat,
	sessions,
	edit,
	onClose,
}: {
	readonly chat: SeenChat;
	readonly sessions: ReadonlyMap<WorkspaceId, string>;
	readonly edit: Editing;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(edit);
	const [words, setWords] = useState("");
	const [newTopic, setNewTopic] = useState(false);
	const found = [...sessions].filter(([, name]) => has(name, words));
	return (
		<RowSheet
			data={{ "data-telegram-link-sheet": "" }}
			Icon={TelegramIcon}
			line={chat.title}
			onClose={onClose}
			title={t("linkTitle")}
		>
			{({ close }) => (
				<Stack align="stretch" gap="small">
					{chat.forum && chat.topic === 0 ? (
						<RowList>
							<CheckRow
								checked={newTopic}
								data={{ "data-telegram-new-topic": "" }}
								description={t("linkNewTopicNote")}
								disabled={action.pending}
								label={t("linkNewTopic")}
								onChange={setNewTopic}
							/>
						</RowList>
					) : null}
					{sessions.size === 0 ? null : (
						<SearchField onChange={setWords} placeholder={t("linkSearch")} value={words} />
					)}
					<ErrorLine text={action.error} />
					{found.length === 0 ? (
						<RowNote>{sessions.size === 0 ? t("linkNoSessions") : t("linkNoMatch")}</RowNote>
					) : (
						<RowList>
							{found.slice(0, SHOWN_SESSIONS).map(([session, name]) => (
								<ChoiceRow
									data={{ "data-telegram-session": session }}
									disabled={action.pending}
									Icon={undefined}
									key={session}
									name={name}
									onChoose={async () => {
										const { chat: id, topic, title } = chat;
										const linked = await action.run((ctx) =>
											edit.link({ chat: id, topic, title, session: sessionOf(session), newTopic }, ctx),
										);
										if (linked.kind === "done") close();
									}}
								/>
							))}
						</RowList>
					)}
				</Stack>
			)}
		</RowSheet>
	);
}

/** How many sessions the sheet lists: the filter finds the rest. */
const SHOWN_SESSIONS = 50;

/** Whether `name` holds every one of `words`, in any order and case. */
function has(name: string, words: string): boolean {
	const folded = name.toLocaleLowerCase();
	return words
		.toLocaleLowerCase()
		.split(/\s+/)
		.every((word) => folded.includes(word));
}
