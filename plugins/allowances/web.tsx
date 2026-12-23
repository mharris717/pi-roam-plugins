// Web facet for `rcarmo.allowances`: contributes the owner-only collapsible sidebar meter (`CodingRailSections`),
// the splittable session `AllowancesPane` (`SessionParts`), `Your preferences -> Allowances`, and ⌘K commands.

import "./allowances.css";
import { IconButton, Stack } from "@earendil-works/elanor-react";
import {
	BACKGROUND_CONTEXT,
	defineFacet,
	type SessionId,
	Translations,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	CheckRow,
	type Command,
	command,
	DockToRightIcon,
	ErrorLine,
	pageHold,
	RefreshIcon,
	RowList,
	RowNote,
	useAction,
	useCommand,
	useHeld,
	useMe,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { openModalRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { preferenceSection, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	SessionParts,
	type SideCommandsProps,
	type SidePartProps,
	sidePart,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
	type AllowanceAccount,
	type AllowanceProvider,
	Allowances,
	estimatedTimeToHitLimitSeconds,
	RailPanelPreference,
	type ReportedAllowance,
	type UsageWindow,
	usageWindowTiming,
} from "./contract.ts";
import { AllowancesPane } from "./contract.web.ts";
import { AllowancesIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { allowancesPlugin } from "./plugin.ts";

const CURRENT = ["current"] as const;
const CHOICE_MODEL = ["model"] as const;
const EMPTY_READ = [] as const;
const POLL_INTERVAL_MS = 60_000;
const CLOCK_INTERVAL_MS = 15_000;

const PROVIDER_META: Readonly<Record<AllowanceProvider, readonly [string, string]>> = {
	"github-copilot": ["GitHub Copilot", "Subscription"],
	"openai-codex": ["ChatGPT / Codex", "Subscription"],
	anthropic: ["Anthropic", "Subscription OAuth"],
	xai: ["xAI", "Subscription OAuth"],
	radius: ["Radius", "Prepaid credits"],
	"opencode-go": ["OpenCode Go", "Subscription API key"],
	openrouter: ["OpenRouter", "API credits"],
};

const numberFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function clampPct(n: number): number {
	return Math.max(0, Math.min(100, n));
}

function fmtPercent(n: number): string {
	return `${numberFmt.format(n)}%`;
}

function fmtMoney(currency: string, value: number): string {
	try {
		return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value);
	} catch {
		return `${currency} ${value.toFixed(2)}`;
	}
}

function fmtTimestamp(at: string): string {
	const ms = Date.parse(at);
	return Number.isFinite(ms) ? dateFmt.format(ms) : at;
}

function fmtDuration(seconds: number): string {
	if (seconds < 60) return "<1m";
	const minutes = Math.floor(seconds / 60);
	const days = Math.floor(minutes / 1440);
	const hours = Math.floor(minutes / 60) % 24;
	if (days > 0) return `${days}d${hours ? ` ${hours}h` : ""}`;
	if (hours > 0) return `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ""}`;
	return `${minutes}m`;
}

function windowLabels(w: UsageWindow) {
	const s = w.durationSeconds;
	const length =
		s === null ? "" : s % 86400 === 0 ? `${s / 86400}d` : s % 3600 === 0 ? `${s / 3600}h` : fmtDuration(s);
	const short = w.limitName === "AI credits" ? "AI" : length || w.limitName.slice(0, 2);
	const label = `${w.limitName}${length ? ` · ${length}${w.periodBasis ? " (estimated)" : ""}` : ""}`;
	return { short, label };
}

function buildWindowView(w: UsageWindow, now: number) {
	const timing = usageWindowTiming(w, new Date(now));
	const elapsed = timing.elapsedPercent;
	const diff = timing.paceDifferenceSeconds;
	const reset = w.resetsAt === null ? null : Date.parse(w.resetsAt) - now;
	const estimate = estimatedTimeToHitLimitSeconds({ reported: w, timing });
	const resetText =
		reset === null ? "Reset not reported" : reset <= 0 ? "Reset due" : `Resets in ${fmtDuration(reset / 1000)}`;
	const elapsedText =
		elapsed === null ? "Elapsed not reported" : `${fmtPercent(elapsed)} elapsed${w.periodBasis ? " (est.)" : ""}`;
	const pace =
		diff === null
			? "Pace unavailable"
			: Math.abs(diff) < 60
				? "On pace"
				: `${fmtDuration(Math.abs(diff))} ${diff > 0 ? "ahead of" : "behind"} pace`;
	const forecast =
		timing.state !== "active"
			? "Exhaustion estimate unavailable"
			: w.limitReached || w.usedPercent >= 100
				? "Limit reached"
				: Number.isFinite(estimate)
					? `Est. runs out in ${fmtDuration(estimate)}`
					: "Not before reset";
	const { short, label } = windowLabels(w);
	const used = clampPct(w.usedPercent);
	const reference = clampPct(elapsed ?? used);
	const style = {
		"--allow-shared-end": `${Math.min(used, reference)}%`,
		"--allow-gap-end": `${Math.max(used, reference)}%`,
		"--allow-elapsed": `${reference}%`,
		"--allow-gap": used > reference ? "var(--allow-ahead)" : "var(--allow-behind)",
	} as CSSProperties;
	const tooltip = `${label}: ${fmtPercent(w.usedPercent)} used; ${elapsedText}\n${resetText}${w.resetsAt ? ` (${fmtTimestamp(w.resetsAt)})` : ""}\n${pace} · ${forecast}`;
	return { short, label, style, elapsed, diff, resetText, elapsedText, pace, forecast, tooltip };
}

export const OpenAllowancesPaneCommand: Command = {
	id: allowancesPlugin.id("open-pane"),
	title: messages.message("commandOpenPane"),
	icon: AllowancesIcon,
};

export const ToggleSidebarAllowancesCommand: Command = {
	id: allowancesPlugin.id("toggle-sidebar"),
	title: messages.message("commandToggleSidebar"),
	icon: DockToRightIcon,
};

export const OpenAllowancesSettingsCommand: Command = {
	id: allowancesPlugin.id("open-settings"),
	title: messages.message("commandOpenSettings"),
	icon: AllowancesIcon,
};

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, AllowancesGlobalCommandsHold);
	command(self, OpenAllowancesPaneCommand);
	command(self, ToggleSidebarAllowancesCommand);
	command(self, OpenAllowancesSettingsCommand);

	self.contribute(CodingRailSections, [
		{
			slot: "body",
			part: allowancesPlugin.id("rail"),
			order: 5,
			component: AllowancesRailSection,
		},
	]);

	self.contribute(SessionParts, [
		sidePart({
			token: AllowancesPane,
			title: messages.message("title"),
			icon: AllowancesIcon,
			component: AllowancesSidePane,
			keepMounted: true,
			commands: AllowancesSessionCommands,
		}),
	]);

	preferenceSection(self, {
		name: "allowances",
		title: messages.message("title"),
		icon: AllowancesIcon,
		component: AllowancesPreferenceSection,
	});
});

function AllowancesGlobalCommandsHold() {
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	const [railShown, setRailShown] = usePreference(RailPanelPreference);
	const action = useAction();

	useCommand(
		ToggleSidebarAllowancesCommand,
		isOwner ? () => action.run((ctx) => setRailShown(!railShown, ctx)) : undefined,
	);
	useCommand(OpenAllowancesSettingsCommand, isOwner ? () => openModalRoute(MeModalRoute, ["allowances"]) : undefined);
	return null;
}

function AllowancesSessionCommands({ open }: SideCommandsProps<undefined>) {
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	useCommand(OpenAllowancesPaneCommand, isOwner ? () => open() : undefined);
	return null;
}

interface AllowancePollState {
	readonly accounts: readonly AllowanceAccount[];
	readonly loading: boolean;
	readonly error: string | undefined;
	readonly now: number;
	readonly refresh: () => void;
}

type StoreSnapshot = {
	readonly accounts: readonly AllowanceAccount[];
	readonly loading: boolean;
	readonly error: string | undefined;
};

const INITIAL_STORE: StoreSnapshot = { accounts: [], loading: false, error: undefined };
let sharedSnapshot: StoreSnapshot = INITIAL_STORE;
let sharedInflight: AbortController | null = null;
const storeListeners = new Set<() => void>();

function publishStore(next: StoreSnapshot): void {
	sharedSnapshot = next;
	for (const fn of storeListeners) fn();
}

function resetSharedStoreIfIdle(): void {
	if (storeListeners.size > 0) return;
	sharedInflight?.abort();
	sharedInflight = null;
	sharedSnapshot = INITIAL_STORE;
}

function triggerSharedLoad(
	client: {
		list(
			args: { refresh?: boolean },
			ctx: ReturnType<typeof withAbortSignal>,
		): Promise<{ accounts: AllowanceAccount[] }>;
	},
	manual: boolean,
): void {
	if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
	if (sharedInflight !== null) {
		if (!manual) return;
		sharedInflight.abort();
	}
	const controller = new AbortController();
	sharedInflight = controller;
	publishStore({ ...sharedSnapshot, loading: true });
	void client
		.list({ ...(manual ? { refresh: true } : {}) }, withAbortSignal(controller.signal, BACKGROUND_CONTEXT))
		.then(
			(res) => {
				if (controller.signal.aborted) return;
				publishStore({ accounts: res.accounts, loading: false, error: undefined });
			},
			(err: unknown) => {
				if (controller.signal.aborted) return;
				publishStore({
					accounts: sharedSnapshot.accounts.map((a) => (a.usage ? { ...a, stale: true } : a)),
					loading: false,
					error: err instanceof Error ? err.message : "Could not check allowances.",
				});
			},
		)
		.finally(() => {
			if (sharedInflight === controller) sharedInflight = null;
		});
}

function useAllowancesData(enabled: boolean): AllowancePollState {
	const hold = useHeld(Allowances, enabled ? {} : undefined, EMPTY_READ);
	const client = hold.kind === "ready" ? hold.held.plain : undefined;
	const clientRef = useRef(client);
	clientRef.current = client;
	const ready = client !== undefined;

	const [snap, setSnap] = useState<StoreSnapshot>(() => sharedSnapshot);
	const [now, setNow] = useState(Date.now);

	useEffect(() => {
		if (!enabled) return;
		const onUpdate = () => {
			setSnap(sharedSnapshot);
			setNow(Date.now());
		};
		storeListeners.add(onUpdate);
		setSnap(sharedSnapshot);
		return () => {
			storeListeners.delete(onUpdate);
			resetSharedStoreIfIdle();
		};
	}, [enabled]);

	useEffect(() => {
		if (!enabled || !ready) return;
		if (sharedSnapshot.accounts.length === 0 && !sharedSnapshot.loading && clientRef.current !== undefined) {
			triggerSharedLoad(clientRef.current, false);
		}
		const pollTimer = setInterval(() => {
			if (clientRef.current !== undefined) triggerSharedLoad(clientRef.current, false);
		}, POLL_INTERVAL_MS);
		const clockTimer = setInterval(() => {
			if (typeof document === "undefined" || document.visibilityState !== "hidden") {
				setNow(Date.now());
			}
		}, CLOCK_INTERVAL_MS);
		const onVisible = () => {
			if (document.visibilityState === "visible" && clientRef.current !== undefined) {
				setNow(Date.now());
				triggerSharedLoad(clientRef.current, false);
			}
		};
		document.addEventListener("visibilitychange", onVisible);

		return () => {
			clearInterval(pollTimer);
			clearInterval(clockTimer);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [enabled, ready]);

	const unavailableError = hold.kind === "failed" ? hold.error : hold.kind === "unavailable" ? hold.why : snap.error;

	return {
		accounts: snap.accounts,
		loading: snap.loading || (enabled && hold.kind === "loading" && snap.accounts.length === 0),
		error: unavailableError,
		now,
		refresh: useCallback(() => {
			if (clientRef.current !== undefined) triggerSharedLoad(clientRef.current, true);
		}, []),
	};
}

/** Tracks the currently mounted Coding session in the main area so the rail can prioritise its account (#2248). */
function useMountedCodingSession(): SessionId | undefined {
	const [sessionId, setSessionId] = useState<SessionId | undefined>(() => {
		const id = document.querySelector<HTMLElement>("[data-coding-session]")?.dataset.codingSession?.trim();
		return id ? (id as SessionId) : undefined;
	});

	useEffect(() => {
		const sync = () => {
			const id = document.querySelector<HTMLElement>("[data-coding-session]")?.dataset.codingSession?.trim();
			const next = id ? (id as SessionId) : undefined;
			setSessionId((prev) => (prev === next ? prev : next));
		};
		const observer = new MutationObserver(sync);
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["data-coding-session"],
		});
		return () => observer.disconnect();
	}, []);

	return sessionId;
}

function useActiveSessionProvider(
	session: SessionId | undefined,
	conversation?: ConversationKey | undefined,
): ProviderId | undefined {
	const mainHold = useMainConversation(session ?? ("" as SessionId));
	const resolvedConv =
		conversation ?? (session !== undefined && mainHold.kind === "ready" ? mainHold.main : undefined);
	const choiceHold = useHeld(
		ConversationChoice,
		session !== undefined && resolvedConv !== undefined ? { session, conversation: resolvedConv } : undefined,
		CHOICE_MODEL,
	);
	return choiceHold.kind === "ready" ? (choiceHold.held.data.model?.provider ?? undefined) : undefined;
}

function AllowancesRailSection() {
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	const prefHold = useHeld(MyPreferences, isOwner ? { key: RailPanelPreference.name } : undefined, CURRENT);
	const shown =
		prefHold.kind === "ready"
			? readPreferenceValue(RailPanelPreference, prefHold.held.data.current)
			: RailPanelPreference.default;

	const session = useMountedCodingSession();
	const activeProviderId = useActiveSessionProvider(session);
	const side = useSessionSide();
	const state = useAllowancesData(isOwner && shown);

	if (!isOwner || !shown) return null;

	return (
		<div className="allowances-root allowances-rail-card" data-allowances-rail="">
			<AllowancesPanelContent
				activeProviderId={activeProviderId}
				activeSessionKey={session ?? null}
				onOpenPane={side ? () => side.open(AllowancesPane) : undefined}
				state={state}
			/>
		</div>
	);
}

function AllowancesSidePane({ session, conversation }: SidePartProps<undefined>) {
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	const activeProviderId = useActiveSessionProvider(session, conversation);
	const state = useAllowancesData(isOwner);

	if (!isOwner) {
		return (
			<div className="allowances-root allowances-pane" data-allowances-pane="">
				<ErrorLine text="Allowances are available only to Pi owners." />
			</div>
		);
	}

	return (
		<div className="allowances-root allowances-pane" data-allowances-pane="">
			<div className="allowances-pane-inner">
				<AllowancesPanelContent
					activeProviderId={activeProviderId}
					activeSessionKey={`${session}:${conversation}`}
					state={state}
				/>
			</div>
		</div>
	);
}

function AllowancesPanelContent({
	state,
	activeProviderId,
	activeSessionKey,
	onOpenPane,
}: {
	readonly state: AllowancePollState;
	readonly activeProviderId: ProviderId | undefined;
	readonly activeSessionKey: string | null;
	readonly onOpenPane?: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const stackRef = useRef<HTMLDivElement>(null);

	const ordered = useMemo(() => {
		if (!activeProviderId) return state.accounts;
		const match = state.accounts.find((a) => a.providerId === activeProviderId);
		if (!match) return state.accounts;
		return [match, ...state.accounts.filter((a) => a.providerId !== activeProviderId)];
	}, [state.accounts, activeProviderId]);

	useLayoutEffect(() => {
		if ((activeProviderId !== undefined || activeSessionKey !== null) && stackRef.current) {
			stackRef.current.scrollTop = 0;
		}
	}, [activeProviderId, activeSessionKey]);

	return (
		<>
			<header className="allowances-header">
				<h2 className="allowances-title">{t("title")}</h2>
				<div className="allowances-actions">
					<output className="allowances-status">
						{state.loading ? t("checking") : state.error ? t("unavailable") : ""}
					</output>
					{onOpenPane ? (
						<IconButton
							aria-label={t("openPaneLabel")}
							density="compact"
							onClick={onOpenPane}
							title={t("openPaneLabel")}
						>
							<DockToRightIcon />
						</IconButton>
					) : null}
					<IconButton
						aria-label={t("refreshLabel")}
						data-allowances-refresh=""
						density="compact"
						disabled={state.loading}
						onClick={state.refresh}
						title={t("refreshLabel")}
					>
						<RefreshIcon />
					</IconButton>
				</div>
			</header>

			<div aria-busy={state.loading} className="allowances-stack" data-allowances-stack="" ref={stackRef}>
				{ordered.map((account) => (
					<AllowanceAccountCard
						account={account}
						activeSessionKey={account.providerId === activeProviderId ? activeSessionKey : null}
						key={account.providerId}
						now={state.now}
					/>
				))}
				{ordered.length === 0 ? (
					<p className="allowances-empty">
						{state.loading ? t("checkingAccounts") : state.error ? t("couldNotCheck") : t("noAccounts")}
					</p>
				) : null}
			</div>

			<div className="allowances-legend">
				{t("legendPrefix")} <span className="allowance-ahead">{t("legendAhead")}</span> ·{" "}
				<span className="allowance-behind">{t("legendBehind")}</span>
			</div>
		</>
	);
}

type FactPair = readonly [string, string];

function quotaFacts(quota: ReportedAllowance): FactPair[] {
	const entries: FactPair[] = [];
	if (quota.unlimited) {
		entries.push(["Allowance", "Unlimited"]);
	} else if (quota.remaining !== null || (quota.entitlement !== null && quota.entitlement > 0)) {
		const count = quota.remaining === null ? "Not reported" : numberFmt.format(quota.remaining);
		const total =
			quota.entitlement === null || quota.entitlement <= 0 ? "" : ` of ${numberFmt.format(quota.entitlement)}`;
		entries.push(["Remaining", `${count}${total}${quota.unit === "unknown" ? "" : ` ${quota.unit}`}`]);
	} else if (quota.remainingPercent === null) {
		entries.push(["Usage", "Not reported"]);
	}
	if (quota.remainingPercent !== null) {
		entries.push([
			"Remaining %",
			`${fmtPercent(quota.remainingPercent)}${quota.remainingPercentSource === "quantity-estimate" ? " (derived)" : ""}`,
		]);
	}
	if (quota.creditsUsed !== null) {
		entries.push(["Credits used this period", numberFmt.format(quota.creditsUsed)]);
	}
	if (quota.overagePermitted !== null || quota.overageCount !== null) {
		const parts = [
			quota.overagePermitted === null ? null : quota.overagePermitted ? "Permitted" : "Not permitted",
			quota.overageCount === null ? null : numberFmt.format(quota.overageCount),
		].filter((x): x is string => x !== null);
		entries.push(["Overage", parts.join(" · ")]);
	}
	return entries;
}

function FactList({ entries }: { readonly entries: readonly FactPair[] }) {
	if (entries.length === 0) return null;
	return (
		<dl className="allowance-facts">
			{entries.map(([key, value]) => (
				<div key={key} style={{ display: "contents" }}>
					<dt>{key}</dt>
					<dd>{value}</dd>
				</div>
			))}
		</dl>
	);
}

function RingGauge({ view }: { readonly view: ReturnType<typeof buildWindowView> }) {
	return (
		<span aria-label={view.tooltip} className="allowance-ring" role="img" style={view.style} title={view.tooltip}>
			{view.short}
		</span>
	);
}

function WindowDetailView({
	window: w,
	now,
	allowance,
}: {
	readonly window: UsageWindow;
	readonly now: number;
	readonly allowance?: ReportedAllowance | undefined;
}) {
	const detail = buildWindowView(w, now);
	const paceClass =
		detail.diff === null || Math.abs(detail.diff) < 60
			? undefined
			: detail.diff > 0
				? "allowance-ahead"
				: "allowance-behind";

	return (
		<div className="allowance-window" data-allowance-window={w.limitName}>
			<div className="allowance-window-title">
				<b>{detail.label}</b>
				<span>{fmtPercent(w.usedPercent)} used</span>
			</div>
			<div aria-label={detail.tooltip} className="allowance-bar" role="img" style={detail.style}>
				{detail.elapsed !== null ? <i aria-hidden="true" /> : null}
			</div>
			<div className="allowance-parts">
				<span>{detail.elapsedText}</span>
				<span title={w.resetsAt ? fmtTimestamp(w.resetsAt) : undefined}>{detail.resetText}</span>
				<span className={paceClass} title="Distance from an even spending schedule, not time left">
					{detail.pace}
				</span>
				<span title="Forecast at the average rate so far, ending at reset">{detail.forecast}</span>
			</div>
			{allowance ? <FactList entries={quotaFacts(allowance)} /> : null}
		</div>
	);
}

function AllowanceAccountCard({
	account,
	activeSessionKey,
	now,
}: {
	readonly account: AllowanceAccount;
	readonly activeSessionKey: string | null;
	readonly now: number;
}) {
	const { t } = useMessages(messages);
	const disclosure = useRef<HTMLDetailsElement>(null);

	// Re-expand when switching to a session using this account; leave manual toggles alone on refreshes/ticks (#2248).
	useLayoutEffect(() => {
		if (activeSessionKey !== null && disclosure.current) {
			disclosure.current.open = true;
		}
	}, [activeSessionKey]);

	const [, subtitle] = PROVIDER_META[account.provider];
	const { usage } = account;
	const windows = usage?.windows ?? [];
	const shown = windows.filter((w) => w.usedPercent > 0 || !w.meteredFeature || w.limitReached);
	if (shown.length === 0 && windows[0]) shown.push(windows[0]);
	const unused = windows.filter((w) => !shown.includes(w));
	const other = usage?.allowances?.filter((entry) => !windows.some((w) => w.meteredFeature === entry.quotaId)) ?? [];

	const info: FactPair[] = usage?.details?.map(({ label, value }) => [label, value] as const) ?? [];
	const balance = usage?.balance;
	if (usage?.credits?.unlimited) info.push(["Credit balance", "Unlimited"]);
	else if (usage?.credits?.balance != null) info.push(["Credit balance", usage.credits.balance]);
	if (usage?.resets) info.push(["Available resets", numberFmt.format(usage.resets.available)]);
	if (balance) info.push(["Available credit", fmtMoney(balance.currency, balance.available)]);
	if (balance && balance.monthSpend !== null)
		info.push(["Spent this month", fmtMoney(balance.currency, balance.monthSpend)]);
	if (usage?.limitReached) info.push(["Account status", "Limit reached"]);

	const quotaFor = (w: UsageWindow) => usage?.allowances?.find((entry) => entry.quotaId === w.meteredFeature);

	return (
		<details
			className="allowance-account"
			data-allowance-account={account.providerId}
			data-allowance-provider={account.provider}
			open={activeSessionKey !== null}
			ref={disclosure}
		>
			<summary>
				<span className="allowance-name">
					{account.accountName} <small>· {usage?.plan || subtitle}</small>
				</span>
				<span className="allowance-indicators">
					{shown.slice(0, 3).map((w, idx) => (
						<RingGauge key={`${w.limitName}-${idx}`} view={buildWindowView(w, now)} />
					))}
					{shown.length > 3 ? <small>+{shown.length - 3}</small> : null}
					{shown.length === 0 && balance ? (
						<small>{fmtMoney(balance.currency, balance.available)} left</small>
					) : null}
					{account.error ? <small>{account.stale ? "Stale" : "Unavailable"}</small> : null}
				</span>
			</summary>
			<div className="allowance-account-body">
				{usage ? (
					<small className="allowance-checked">
						{account.stale ? "Last checked" : "Checked"} {fmtTimestamp(usage.checkedAt)}
					</small>
				) : null}
				{account.error ? <p className="allowance-error">{account.error}</p> : null}
				{shown.map((w, idx) => (
					<WindowDetailView allowance={quotaFor(w)} key={`${w.limitName}-${idx}`} now={now} window={w} />
				))}
				<FactList entries={info} />
				{unused.length > 0 ? (
					<details>
						<summary>{t("unusedLimits", unused.length)}</summary>
						{unused.map((w, idx) => (
							<WindowDetailView allowance={quotaFor(w)} key={`${w.limitName}-${idx}`} now={now} window={w} />
						))}
					</details>
				) : null}
				{other.length > 0 ? (
					<details>
						<summary>{t("otherAllowances")}</summary>
						{other.map((quota) => (
							<div className="allowance-window" key={quota.quotaId}>
								<b>{quota.label}</b>
								<FactList entries={quotaFacts(quota)} />
								{quota.resetsAt ? <small>Reset: {fmtTimestamp(quota.resetsAt)}</small> : null}
							</div>
						))}
					</details>
				) : null}
				{usage && windows.length === 0 && info.length === 0 && other.length === 0 ? <p>{t("noMetered")}</p> : null}
			</div>
		</details>
	);
}

function AllowancesPreferenceSection() {
	const { t } = useMessages(messages);
	const [railShown, setRailShown] = usePreference(RailPanelPreference);
	const action = useAction();
	return (
		<Stack
			data-allowances-settings=""
			gap="small"
			style={{ paddingBlockStart: "var(--semantic-dimension-space-padding-medium)" }}
		>
			<RowNote>{t("sectionLead")}</RowNote>
			<RowList>
				<CheckRow
					checked={railShown}
					data={{ "data-allowances-rail-checkbox": "" }}
					description={t("railShowDescription")}
					disabled={action.pending}
					label={t("railShowLabel")}
					onChange={(next) => void action.run((ctx) => setRailShown(next, ctx))}
				/>
			</RowList>
			<ErrorLine text={action.error} />
		</Stack>
	);
}
