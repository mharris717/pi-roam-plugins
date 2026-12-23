// Web facet for `rcarmo.subscriptions`: contributes the owner-only frameless bottom sidebar meter,
// the permanent footer gauge beside Inbox (with a rich Context/Cache-style `Popover`),
// the splittable session `SubscriptionsPane` (`SessionParts`), `Your preferences -> Subscriptions`, and ⌘K commands.

import "./subscriptions.css";
import { IconButton, Stack } from "@earendil-works/elanor-react";
import {
	BACKGROUND_CONTEXT,
	defineFacet,
	type KindName,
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
	Popover,
	pageHold,
	RefreshIcon,
	RowList,
	RowNote,
	useAction,
	useCommand,
	useHeld,
	useMe,
	useMessages,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { openModalRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { preferenceSection, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { useMainConversation, usePaneConversations } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	SessionParts,
	type SideCommandsProps,
	type SidePartProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	estimatedTimeToHitLimitSeconds,
	RailPanelPreference,
	type ReportedAllowance,
	type SubscriptionAccount,
	type SubscriptionProvider,
	Subscriptions,
	type UsageWindow,
	usageWindowTiming,
} from "./contract.ts";
import { SubscriptionsPane } from "./contract.web.ts";
import { SubscriptionsIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { subscriptionsPlugin } from "./plugin.ts";

const CURRENT = ["current"] as const;
const CHOICE_MODEL = ["model"] as const;
const EMPTY_READ = [] as const;
const POLL_INTERVAL_MS = 60_000;
const CLOCK_INTERVAL_MS = 15_000;
/** Shared bottom-dock ordering: Subscriptions sits at 10 so a CPU/system pane at 20 docks directly below it. */
const SUBSCRIPTIONS_DOCK_ORDER = 10;

const PROVIDER_META: Readonly<Record<SubscriptionProvider, readonly [string, string, KindName]>> = {
	"github-copilot": ["GitHub Copilot", "Subscription", "pi.providers.github-copilot" as KindName],
	"openai-codex": ["OpenAI Codex", "Subscription", "pi.providers.openai-codex" as KindName],
	openai: ["OpenAI", "ChatGPT OAuth", "pi.providers.openai" as KindName],
	anthropic: ["Anthropic", "Subscription OAuth", "pi.providers.anthropic" as KindName],
	xai: ["xAI", "Subscription OAuth", "pi.providers.xai" as KindName],
	radius: ["Radius", "Prepaid credits", "pi.providers.radius" as KindName],
	"opencode-go": ["OpenCode Go", "Subscription", "pi.providers.opencode-go" as KindName],
	openrouter: ["OpenRouter", "API credits", "pi.providers.openrouter" as KindName],
	deepseek: ["DeepSeek", "Prepaid balance", "pi.providers.deepseek" as KindName],
	moonshotai: ["Moonshot AI", "Prepaid balance", "pi.providers.moonshotai" as KindName],
	"moonshotai-cn": ["Moonshot AI CN", "Prepaid balance", "pi.providers.moonshotai-cn" as KindName],
};

const numberFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const compactFmt = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function fmtCountCompact(n: number): string {
	return Math.abs(n) >= 10_000 ? compactFmt.format(n) : numberFmt.format(n);
}

function DisclosureChevron() {
	return (
		<span aria-hidden="true" className="subscription-chevron">
			<svg aria-hidden="true" fill="none" height="10" viewBox="0 0 12 12" width="10">
				<path
					d="M4.25 2.5L7.75 6L4.25 9.5"
					stroke="currentColor"
					strokeLinecap="round"
					strokeLinejoin="round"
					strokeWidth="1.5"
				/>
			</svg>
		</span>
	);
}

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
	const resetShort = reset === null ? "–" : reset <= 0 ? "Due now" : `in ${fmtDuration(reset / 1000)}`;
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
			? "Unavailable"
			: w.limitReached || w.usedPercent >= 100
				? "Limit reached"
				: Number.isFinite(estimate)
					? `in ${fmtDuration(estimate)}`
					: "Not before reset";
	const { short, label } = windowLabels(w);
	const used = clampPct(w.usedPercent);
	const reference = clampPct(elapsed ?? used);
	const style = {
		"--sub-shared-end": `${Math.min(used, reference)}%`,
		"--sub-gap-end": `${Math.max(used, reference)}%`,
		"--sub-elapsed": `${reference}%`,
		"--sub-gap": used > reference ? "var(--sub-ahead)" : "var(--sub-behind)",
	} as CSSProperties;
	const tooltip = `${label}: ${fmtPercent(w.usedPercent)} used; ${elapsedText}\n${resetText}${w.resetsAt ? ` (${fmtTimestamp(w.resetsAt)})` : ""}\n${pace} · ${forecast}`;
	return {
		short,
		label,
		style,
		used,
		reference,
		elapsed,
		diff,
		resetText,
		resetShort,
		elapsedText,
		pace,
		forecast,
		tooltip,
	};
}

export const OpenSubscriptionsPaneCommand: Command = {
	id: subscriptionsPlugin.id("open-pane"),
	title: messages.message("commandOpenPane"),
	icon: SubscriptionsIcon,
};

export const ToggleSidebarSubscriptionsCommand: Command = {
	id: subscriptionsPlugin.id("toggle-sidebar"),
	title: messages.message("commandToggleSidebar"),
	icon: DockToRightIcon,
};

export const OpenSubscriptionsSettingsCommand: Command = {
	id: subscriptionsPlugin.id("open-settings"),
	title: messages.message("commandOpenSettings"),
	icon: SubscriptionsIcon,
};

let activeSessionPaneOpener: (() => void) | undefined;
const openerListeners = new Set<() => void>();

function setSessionPaneOpener(fn: (() => void) | undefined): void {
	activeSessionPaneOpener = fn;
	for (const listener of openerListeners) listener();
}

function useSessionPaneOpener(): (() => void) | undefined {
	const [opener, setOpener] = useState<(() => void) | undefined>(() => activeSessionPaneOpener);
	useEffect(() => {
		const sync = () => setOpener(() => activeSessionPaneOpener);
		openerListeners.add(sync);
		sync();
		return () => {
			openerListeners.delete(sync);
		};
	}, []);
	return opener;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, SubscriptionsPageHold);
	command(self, OpenSubscriptionsPaneCommand);
	command(self, ToggleSidebarSubscriptionsCommand);
	command(self, OpenSubscriptionsSettingsCommand);

	self.contribute(SessionParts, [
		sidePart({
			token: SubscriptionsPane,
			title: messages.message("title"),
			icon: SubscriptionsIcon,
			component: SubscriptionsSidePane,
			keepMounted: true,
			commands: SubscriptionsSessionCommands,
		}),
	]);

	preferenceSection(self, {
		name: "subscriptions",
		title: messages.message("title"),
		icon: SubscriptionsIcon,
		component: SubscriptionsPreferenceSection,
	});
});

function SubscriptionsPageHold() {
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	const prefHold = useHeld(MyPreferences, isOwner ? { key: RailPanelPreference.name } : undefined, CURRENT);
	const railShown =
		prefHold.kind === "ready"
			? readPreferenceValue(RailPanelPreference, prefHold.held.data.current)
			: RailPanelPreference.default;
	const [, setRailShown] = usePreference(RailPanelPreference);
	const action = useAction();

	const toggleRail = useCallback(() => {
		void action.run((ctx) => setRailShown(!railShown, ctx));
	}, [action, railShown, setRailShown]);

	useCommand(ToggleSidebarSubscriptionsCommand, isOwner ? toggleRail : undefined);
	useCommand(
		OpenSubscriptionsSettingsCommand,
		isOwner ? () => openModalRoute(MeModalRoute, ["subscriptions"]) : undefined,
	);

	if (!isOwner) return null;
	return <SubscriptionsBottomDockController onToggleRail={toggleRail} railShown={railShown} />;
}

function SubscriptionsSessionCommands({ open }: SideCommandsProps<undefined>) {
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	useCommand(OpenSubscriptionsPaneCommand, isOwner ? () => open() : undefined);

	useEffect(() => {
		if (!isOwner) return;
		const handler = () => open();
		setSessionPaneOpener(handler);
		return () => {
			if (activeSessionPaneOpener === handler) setSessionPaneOpener(undefined);
		};
	}, [isOwner, open]);

	return null;
}

interface SubscriptionPollState {
	readonly accounts: readonly SubscriptionAccount[];
	readonly loading: boolean;
	readonly error: string | undefined;
	readonly now: number;
	readonly refresh: () => void;
	readonly refreshProvider: (providerId: ProviderId) => void;
}

type StoreSnapshot = {
	readonly accounts: readonly SubscriptionAccount[];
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
			args: { refresh?: boolean; providerId?: ProviderId },
			ctx: ReturnType<typeof withAbortSignal>,
		): Promise<{ accounts: SubscriptionAccount[] }>;
	},
	manual: boolean,
	targetProviderId?: ProviderId,
): void {
	if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
	if (sharedInflight !== null) {
		if (!manual && targetProviderId === undefined) return;
		sharedInflight.abort();
	}
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), 15_000);
	sharedInflight = controller;
	publishStore({ ...sharedSnapshot, loading: true });
	void client
		.list(
			{
				...(manual ? { refresh: true } : {}),
				...(targetProviderId !== undefined ? { providerId: targetProviderId } : {}),
			},
			withAbortSignal(controller.signal, BACKGROUND_CONTEXT),
		)
		.then(
			(res) => {
				if (controller.signal.aborted) return;
				let nextAccounts = res.accounts;
				if (targetProviderId !== undefined && sharedSnapshot.accounts.length > 0) {
					const byId = new Map(res.accounts.map((a) => [a.providerId, a]));
					const merged = sharedSnapshot.accounts.map((a) => byId.get(a.providerId) ?? a);
					for (const item of res.accounts) {
						if (!merged.some((a) => a.providerId === item.providerId)) merged.push(item);
					}
					nextAccounts = merged;
				}
				publishStore({ accounts: nextAccounts, loading: false, error: undefined });
			},
			(err: unknown) => {
				if (controller.signal.aborted && sharedInflight !== controller) return;
				publishStore({
					accounts: sharedSnapshot.accounts.map((a) => (a.usage ? { ...a, stale: true } : a)),
					loading: false,
					error: err instanceof Error ? err.message : "Could not check subscriptions.",
				});
			},
		)
		.finally(() => {
			clearTimeout(timeoutId);
			if (sharedInflight === controller) {
				sharedInflight = null;
				if (sharedSnapshot.loading) {
					publishStore({ ...sharedSnapshot, loading: false });
				}
			}
		});
}

function useSubscriptionsData(enabled: boolean): SubscriptionPollState {
	const hold = useHeld(Subscriptions, enabled ? {} : undefined, EMPTY_READ);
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
		refreshProvider: useCallback((providerId: ProviderId) => {
			if (clientRef.current !== undefined) triggerSharedLoad(clientRef.current, false, providerId);
		}, []),
	};
}

/** Reads the `(ProviderLabel)` text rendered inside the active composer's `ModelPicker` (Start screen or optimistic pick). */
function readActiveComposerProviderLabel(): string | undefined {
	const nameEl =
		document.querySelector<HTMLElement>("[data-focused] [data-composer-root] [data-providers-name]") ??
		document.querySelector<HTMLElement>("main [data-composer-root] [data-providers-name]") ??
		document.querySelector<HTMLElement>("[data-composer-root] [data-providers-name]");
	const siblingText = nameEl?.nextElementSibling?.textContent?.trim();
	if (!siblingText) return undefined;
	const match = /^\((.+)\)$/.exec(siblingText);
	return match?.[1]?.trim() || undefined;
}

/** Reads the focused pane's title inside an active Coding session (so focused subagent tabs resolve their own model). */
function readFocusedSessionPaneTitle(): string | undefined {
	return document
		.querySelector<HTMLElement>("[data-coding-session] [data-focused] [data-active] [data-pane-title]")
		?.textContent?.trim();
}

interface ActiveChatContext {
	readonly session: SessionId | undefined;
	readonly focusedPaneTitle: string | undefined;
	readonly pickerProviderLabel: string | undefined;
}

function readDomChatContext(): ActiveChatContext {
	const rawSession = document.querySelector<HTMLElement>("[data-coding-session]")?.dataset.codingSession?.trim();
	return {
		session: rawSession ? (rawSession as SessionId) : undefined,
		focusedPaneTitle: readFocusedSessionPaneTitle(),
		pickerProviderLabel: readActiveComposerProviderLabel(),
	};
}

function useDomChatContext(): ActiveChatContext {
	const [ctx, setCtx] = useState<ActiveChatContext>(readDomChatContext);

	useEffect(() => {
		let queued = false;
		const sync = () => {
			if (queued) return;
			queued = true;
			queueMicrotask(() => {
				queued = false;
				const next = readDomChatContext();
				setCtx((prev) =>
					prev.session === next.session &&
					prev.focusedPaneTitle === next.focusedPaneTitle &&
					prev.pickerProviderLabel === next.pickerProviderLabel
						? prev
						: next,
				);
			});
		};
		const observer = new MutationObserver(sync);
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			characterData: true,
			attributes: true,
			attributeFilter: ["data-coding-session", "data-focused", "data-active"],
		});
		return () => observer.disconnect();
	}, []);

	return ctx;
}

/** Resolves the live `ProviderId` selected in an active Coding session (main chat or focused subagent chat). */
function SessionActiveProviderProbe({
	session,
	focusedPaneTitle,
	onProvider,
}: {
	readonly session: SessionId;
	readonly focusedPaneTitle: string | undefined;
	readonly onProvider: (providerId: ProviderId | undefined) => void;
}) {
	const mainHold = useMainConversation(session);
	const panesHold = usePaneConversations(session);

	const activeConversation = useMemo<ConversationKey | undefined>(() => {
		if (panesHold.kind === "ready" && focusedPaneTitle) {
			const sub = panesHold.conversations.find((c) => c.kind === "subagent" && c.name === focusedPaneTitle);
			if (sub) return sub.conversation;
		}
		return mainHold.kind === "ready" ? mainHold.main : undefined;
	}, [panesHold, focusedPaneTitle, mainHold]);

	const choiceHold = useHeld(
		ConversationChoice,
		activeConversation !== undefined ? { session, conversation: activeConversation } : undefined,
		CHOICE_MODEL,
	);
	const providerId = choiceHold.kind === "ready" ? (choiceHold.held.data.model?.provider ?? undefined) : undefined;

	useEffect(() => {
		onProvider(providerId);
	}, [providerId, onProvider]);

	return null;
}

interface DockMount {
	readonly id: string;
	readonly dockSlot: HTMLElement;
	readonly footGaugeId: string;
	readonly footGaugeSlot: HTMLElement | null;
	readonly collapsed: boolean;
}

let slotIdSeq = 0;
const slotIds = new WeakMap<HTMLElement, string>();

function slotKeyOf(el: HTMLElement): string {
	let id = slotIds.get(el);
	if (!id) {
		slotIdSeq += 1;
		id = `subscriptions-slot-${slotIdSeq}`;
		slotIds.set(el, id);
	}
	return id;
}

/** Ensures a shared `[data-rcarmo-rail-dock]` container exists immediately before `footEl` and mounts an ordered slot. */
function ensureDockSlot(footEl: HTMLElement, slotName: string, order: number): HTMLElement | null {
	const parent = footEl.parentElement;
	if (!parent) return null;
	let dock = parent.querySelector<HTMLElement>(":scope > [data-rcarmo-rail-dock]");
	if (!dock) {
		dock = document.createElement("div");
		dock.setAttribute("data-rcarmo-rail-dock", "");
		parent.insertBefore(dock, footEl);
	} else if (dock.nextElementSibling !== footEl) {
		parent.insertBefore(dock, footEl);
	}
	let slot = dock.querySelector<HTMLElement>(`:scope > [data-rcarmo-rail-slot="${slotName}"]`);
	if (!slot) {
		slot = document.createElement("div");
		slot.setAttribute("data-rcarmo-rail-slot", slotName);
		slot.style.order = String(order);
		dock.append(slot);
	}
	return slot;
}

/** Ensures a permanent gauge slot inside `[data-coding-rail-foot]` directly beside `[data-coding-inbox-entry]`. */
function ensureFootGaugeSlot(footEl: HTMLElement): HTMLElement {
	const anchor =
		footEl.querySelector<HTMLElement>(":scope > [data-coding-inbox-entry]") ??
		footEl.querySelector<HTMLElement>(":scope > [data-coding-things-switch]") ??
		footEl.querySelector<HTMLElement>(":scope > [data-coding-pi-settings]");
	let slot = footEl.querySelector<HTMLElement>(":scope > [data-rcarmo-foot-gauge-slot]");
	if (!slot) {
		slot = document.createElement("span");
		slot.setAttribute("data-rcarmo-foot-gauge-slot", "");
	}
	if (anchor !== null) {
		if (slot.nextElementSibling !== anchor) {
			footEl.insertBefore(slot, anchor);
		}
	} else if (slot.parentElement !== footEl) {
		footEl.append(slot);
	}
	return slot;
}

function useSidebarBottomDockSlots(): readonly DockMount[] {
	const [mounts, setMounts] = useState<readonly DockMount[]>([]);

	useEffect(() => {
		const createdDockSlots = new Set<HTMLElement>();
		const createdFootSlots = new Set<HTMLElement>();

		const sync = () => {
			const foots = [...document.querySelectorAll<HTMLElement>("[data-coding-rail-foot]")];
			const next: DockMount[] = [];
			const seenDock = new Set<HTMLElement>();
			const seenFoot = new Set<HTMLElement>();

			for (const foot of foots) {
				const dockSlot = ensureDockSlot(foot, "subscriptions", SUBSCRIPTIONS_DOCK_ORDER);
				if (!dockSlot) continue;
				const footGaugeSlot = ensureFootGaugeSlot(foot);
				createdDockSlots.add(dockSlot);
				createdFootSlots.add(footGaugeSlot);
				seenDock.add(dockSlot);
				seenFoot.add(footGaugeSlot);
				const sidebar = foot.closest<HTMLElement>("[data-coding-sidebar]");
				const collapsed = sidebar?.hasAttribute("data-collapsed") ?? false;
				next.push({
					id: slotKeyOf(dockSlot),
					dockSlot,
					footGaugeId: slotKeyOf(footGaugeSlot),
					footGaugeSlot,
					collapsed,
				});
			}

			for (const staleSlot of [...createdDockSlots]) {
				if (!seenDock.has(staleSlot) || !staleSlot.isConnected) {
					const parentDock = staleSlot.parentElement;
					staleSlot.remove();
					if (parentDock?.hasAttribute("data-rcarmo-rail-dock") && parentDock.childElementCount === 0) {
						parentDock.remove();
					}
					createdDockSlots.delete(staleSlot);
				}
			}
			for (const staleFoot of [...createdFootSlots]) {
				if (!seenFoot.has(staleFoot) || !staleFoot.isConnected) {
					staleFoot.remove();
					createdFootSlots.delete(staleFoot);
				}
			}

			setMounts((prev) => {
				if (
					prev.length === next.length &&
					prev.every(
						(p, i) =>
							p.dockSlot === next[i]?.dockSlot &&
							p.footGaugeSlot === next[i]?.footGaugeSlot &&
							p.collapsed === next[i]?.collapsed,
					)
				) {
					return prev;
				}
				return next;
			});
		};

		sync();
		const observer = new MutationObserver(sync);
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["data-collapsed", "data-coding-rail-foot"],
		});

		return () => {
			observer.disconnect();
			for (const slot of createdDockSlots) {
				const parentDock = slot.parentElement;
				slot.remove();
				if (parentDock?.hasAttribute("data-rcarmo-rail-dock") && parentDock.childElementCount === 0) {
					parentDock.remove();
				}
			}
			for (const footSlot of createdFootSlots) {
				footSlot.remove();
			}
		};
	}, []);

	return mounts;
}

function resolveActiveAccount(
	accounts: readonly SubscriptionAccount[],
	activeProviderId: ProviderId | undefined,
	pickerProviderLabel: string | undefined,
): SubscriptionAccount | undefined {
	if (activeProviderId !== undefined) {
		const byId = accounts.find((a) => a.providerId === activeProviderId);
		if (byId !== undefined) return byId;
	}
	if (pickerProviderLabel) {
		const norm = pickerProviderLabel.toLowerCase();
		const byLabel = accounts.find(
			(a) => a.accountName.toLowerCase() === norm || PROVIDER_META[a.provider][0].toLowerCase() === norm,
		);
		if (byLabel !== undefined) return byLabel;
	}
	return undefined;
}

function orderAccountsByActive(
	accounts: readonly SubscriptionAccount[],
	activeAccountId: ProviderId | undefined,
): readonly SubscriptionAccount[] {
	if (!activeAccountId) return accounts;
	const match = accounts.find((a) => a.providerId === activeAccountId);
	if (!match) return accounts;
	return [match, ...accounts.filter((a) => a.providerId !== activeAccountId)];
}

function SubscriptionsBottomDockController({
	railShown,
	onToggleRail,
}: {
	readonly railShown: boolean;
	readonly onToggleRail: () => void;
}) {
	const domChat = useDomChatContext();
	const [sessionProviderId, setSessionProviderId] = useState<ProviderId | undefined>(undefined);
	const effectiveProviderId = domChat.session !== undefined ? sessionProviderId : undefined;

	const state = useSubscriptionsData(true);
	const activeAccount = useMemo(
		() => resolveActiveAccount(state.accounts, effectiveProviderId, domChat.pickerProviderLabel),
		[state.accounts, effectiveProviderId, domChat.pickerProviderLabel],
	);
	const activeAccountId = activeAccount?.providerId;
	const prevActiveRef = useRef<ProviderId | undefined>(undefined);

	useEffect(() => {
		if (activeAccountId !== undefined && activeAccountId !== prevActiveRef.current) {
			prevActiveRef.current = activeAccountId;
			state.refreshProvider(activeAccountId);
		} else if (activeAccountId === undefined) {
			prevActiveRef.current = undefined;
		}
	}, [activeAccountId, state.refreshProvider]);

	const mounts = useSidebarBottomDockSlots();
	const openPane = useSessionPaneOpener();

	const orderedAccounts = useMemo(
		() => orderAccountsByActive(state.accounts, activeAccountId),
		[state.accounts, activeAccountId],
	);
	const hasConnectedAccounts = orderedAccounts.length > 0;
	const featured = orderedAccounts[0];
	const activeKey = `${domChat.session ?? "start"}:${activeAccountId ?? domChat.pickerProviderLabel ?? ""}`;

	return (
		<>
			{domChat.session !== undefined ? (
				<SessionActiveProviderProbe
					focusedPaneTitle={domChat.focusedPaneTitle}
					onProvider={setSessionProviderId}
					session={domChat.session}
				/>
			) : null}
			{mounts.map((mount) => (
				<span key={mount.id} style={{ display: "contents" }}>
					{hasConnectedAccounts && featured !== undefined && mount.footGaugeSlot !== null
						? createPortal(
								<PermanentFootSubscriptionGauge
									accounts={orderedAccounts}
									collapsed={mount.collapsed}
									featured={featured}
									loading={state.loading}
									now={state.now}
									onOpenPane={openPane}
									onRefresh={state.refresh}
									onToggleRail={onToggleRail}
									railShown={railShown}
								/>,
								mount.footGaugeSlot,
								mount.footGaugeId,
							)
						: null}
					{hasConnectedAccounts && railShown && !mount.collapsed
						? createPortal(
								<div className="subscriptions-root subscriptions-rail-pane" data-subscriptions-rail="">
									<SubscriptionsPanelContent
										activeAccountId={activeAccountId}
										activeContextKey={activeKey}
										compactRail
										onOpenPane={openPane}
										state={state}
									/>
								</div>,
								mount.dockSlot,
								mount.id,
							)
						: null}
				</span>
			))}
		</>
	);
}

/** Rich Context/Cache-style figure section inside the permanent Inbox-side gauge Popover (`figures.tsx` parity). */
function AccountPopoverSection({
	account,
	heading,
	now,
}: {
	readonly account: SubscriptionAccount;
	readonly heading: "title" | "part";
	readonly now: number;
}) {
	const { t } = useMessages(messages);
	const [, subtitle, fallbackKind] = PROVIDER_META[account.provider];
	const markKind = account.thingKind ?? fallbackKind;
	const { usage } = account;
	const windows = usage?.windows ?? [];
	const primary = windows.find((w) => w.kind === "primary") ?? windows[0];
	const balance = usage?.balance;
	const planText = usage?.plan ?? subtitle;

	let headline = "–";
	if (primary !== undefined) {
		headline = `${fmtPercent(clampPct(100 - primary.usedPercent))} left`;
	} else if (balance !== undefined) {
		headline = fmtMoney(balance.currency, balance.available);
	} else if (account.error !== null) {
		headline = t("unavailable");
	}

	const titleInner = (
		<>
			<ProviderMark kind={markKind} name={account.accountName} size="12px" />
			<span className="subscriptions-pop-name">{account.accountName}</span>
			{planText ? <span className="subscriptions-pop-plan">· {planText}</span> : null}
		</>
	);

	if (primary !== undefined) {
		const view = buildWindowView(primary, now);
		const sharedPct = Math.min(view.used, view.reference);
		const gapPct = Math.max(0, Math.max(view.used, view.reference) - sharedPct);
		const ahead = view.used > view.reference;
		const matchingQuota = usage?.allowances?.find((q) => q.quotaId === primary.meteredFeature);
		const usedQty =
			matchingQuota?.creditsUsed ??
			(matchingQuota && matchingQuota.entitlement !== null && matchingQuota.remaining !== null
				? Math.max(0, matchingQuota.entitlement - matchingQuota.remaining)
				: null);
		const usedDetail =
			matchingQuota && matchingQuota.entitlement !== null && usedQty !== null
				? `${fmtPercent(primary.usedPercent)} (${fmtCountCompact(usedQty)}/${fmtCountCompact(matchingQuota.entitlement)})`
				: fmtPercent(primary.usedPercent);

		return (
			<section className="subscriptions-pop-section" data-subscriptions-pop-account={account.providerId}>
				<header className="subscriptions-pop-head">
					{heading === "title" ? (
						<Popover.Title className="subscriptions-pop-title">{titleInner}</Popover.Title>
					) : (
						<h3 className="subscriptions-pop-heading">{titleInner}</h3>
					)}
					<span className="subscriptions-pop-headline" data-subscriptions-headline="">
						{headline}
					</span>
				</header>
				<span aria-hidden="true" className="subscriptions-pop-bar">
					{sharedPct > 0 ? <span data-part="used" style={{ flexGrow: sharedPct / 100 }} /> : null}
					{gapPct > 0 ? <span data-part={ahead ? "ahead" : "behind"} style={{ flexGrow: gapPct / 100 }} /> : null}
				</span>
				<dl className="subscriptions-pop-rows">
					<div data-part="used">
						<dt>{t("usedLabel")}</dt>
						<dd>{usedDetail}</dd>
					</div>
					{view.elapsed !== null ? (
						<div data-part={ahead ? "ahead" : "behind"}>
							<dt>{t("elapsedLabel")}</dt>
							<dd>
								{fmtPercent(view.elapsed)} · {view.pace}
							</dd>
						</div>
					) : null}
					<div>
						<dt>{t("resetsLabel")}</dt>
						<dd>{view.resetShort}</dd>
					</div>
					<div>
						<dt>{t("forecastLabel")}</dt>
						<dd>{view.forecast}</dd>
					</div>
				</dl>
			</section>
		);
	}

	return (
		<section className="subscriptions-pop-section" data-subscriptions-pop-account={account.providerId}>
			<header className="subscriptions-pop-head">
				{heading === "title" ? (
					<Popover.Title className="subscriptions-pop-title">{titleInner}</Popover.Title>
				) : (
					<h3 className="subscriptions-pop-heading">{titleInner}</h3>
				)}
				<span className="subscriptions-pop-headline" data-subscriptions-headline="">
					{headline}
				</span>
			</header>
			{balance !== undefined ? (
				<span aria-hidden="true" className="subscriptions-pop-bar">
					<span data-part={balance.available > 0 ? "behind" : "ahead"} style={{ flexGrow: 1 }} />
				</span>
			) : null}
			<dl className="subscriptions-pop-rows">
				{balance !== undefined ? (
					<div data-part={balance.available > 0 ? "behind" : "ahead"}>
						<dt>{t("availableCreditLabel")}</dt>
						<dd>{fmtMoney(balance.currency, balance.available)}</dd>
					</div>
				) : null}
				{balance && balance.monthSpend !== null ? (
					<div>
						<dt>{t("monthSpendLabel")}</dt>
						<dd>{fmtMoney(balance.currency, balance.monthSpend)}</dd>
					</div>
				) : null}
				{account.error !== null ? (
					<div>
						<dt>{t("unavailable")}</dt>
						<dd>{account.error}</dd>
					</div>
				) : null}
			</dl>
		</section>
	);
}

function PermanentFootSubscriptionGauge({
	featured,
	accounts,
	collapsed,
	railShown,
	loading,
	now,
	onToggleRail,
	onOpenPane,
	onRefresh,
}: {
	readonly featured: SubscriptionAccount;
	readonly accounts: readonly SubscriptionAccount[];
	readonly collapsed: boolean;
	readonly railShown: boolean;
	readonly loading: boolean;
	readonly now: number;
	readonly onToggleRail: () => void;
	readonly onOpenPane: (() => void) | undefined;
	readonly onRefresh: () => void;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const [, subtitle, fallbackKind] = PROVIDER_META[featured.provider];
	const markKind = featured.thingKind ?? fallbackKind;
	const windows = featured.usage?.windows ?? [];
	const primary = windows.find((w) => w.kind === "primary") ?? windows[0];
	const balance = featured.usage?.balance;

	let ringStyle: CSSProperties;
	let summaryLine: string;

	if (primary !== undefined) {
		const view = buildWindowView(primary, now);
		ringStyle = view.style;
		const remPct = clampPct(100 - primary.usedPercent);
		summaryLine = `${featured.accountName} · ${fmtPercent(remPct)} remaining (${view.resetText})`;
	} else if (balance !== undefined) {
		const healthy = balance.available > 0;
		ringStyle = {
			"--sub-shared-end": "0%",
			"--sub-gap-end": "100%",
			"--sub-gap": healthy ? "var(--semantic-color-icon-positive)" : "var(--semantic-color-icon-negative)",
		} as CSSProperties;
		summaryLine = `${featured.accountName} · ${fmtMoney(balance.currency, balance.available)} left`;
	} else if (featured.error !== null) {
		ringStyle = {
			"--sub-shared-end": "0%",
			"--sub-gap-end": "100%",
			"--sub-gap": "var(--semantic-color-icon-negative)",
		} as CSSProperties;
		summaryLine = `${featured.accountName} · ${featured.error}`;
	} else {
		ringStyle = {
			"--sub-shared-end": "0%",
			"--sub-gap-end": "100%",
			"--sub-gap": "var(--semantic-color-icon-secondary)",
		} as CSSProperties;
		summaryLine = `${featured.accountName} · ${subtitle}`;
	}

	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				aria-label={summaryLine}
				className="subscriptions-root subscriptions-foot-btn"
				closeDelay={140}
				data-subscriptions-compact={featured.providerId}
				data-subscriptions-foot-gauge={featured.providerId}
				delay={160}
				openOnHover
			>
				<span className="subscriptions-compact-ring" style={ringStyle}>
					<ProviderMark kind={markKind} name={featured.accountName} size="10px" />
				</span>
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner
					align={collapsed ? "end" : "end"}
					side={collapsed ? "inline-end" : "top"}
					sideOffset={6}
				>
					<Popover.Popup data-subscriptions-popover="" initialFocus={false}>
						<div className="subscriptions-root subscriptions-pop-body">
							{accounts.slice(0, 3).map((acc, idx) => (
								<AccountPopoverSection
									account={acc}
									heading={idx === 0 ? "title" : "part"}
									key={acc.providerId}
									now={now}
								/>
							))}
							<div className="subscriptions-pop-foot">
								{!collapsed ? (
									<button
										className="subscriptions-pop-link"
										data-subscriptions-pop-toggle=""
										onClick={onToggleRail}
										type="button"
									>
										{railShown ? t("hideSidebarPane") : t("showSidebarPane")}
									</button>
								) : null}
								<div className="subscriptions-pop-actions">
									{onOpenPane ? (
										<IconButton
											aria-label={t("openPaneLabel")}
											density="compact"
											hierarchy="tertiary"
											onClick={onOpenPane}
											title={t("openPaneLabel")}
										>
											<DockToRightIcon />
										</IconButton>
									) : null}
									<IconButton
										aria-label={t("refreshLabel")}
										density="compact"
										disabled={loading}
										hierarchy="tertiary"
										onClick={onRefresh}
										title={t("refreshLabel")}
									>
										<RefreshIcon />
									</IconButton>
								</div>
							</div>
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function useSessionConversationProvider(session: SessionId, conversation: ConversationKey): ProviderId | undefined {
	const choiceHold = useHeld(ConversationChoice, { session, conversation }, CHOICE_MODEL);
	return choiceHold.kind === "ready" ? (choiceHold.held.data.model?.provider ?? undefined) : undefined;
}

function SubscriptionsSidePane({ session, conversation }: SidePartProps<undefined>) {
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	const activeProviderId = useSessionConversationProvider(session, conversation);
	const state = useSubscriptionsData(isOwner);

	if (!isOwner) {
		return (
			<div className="subscriptions-root subscriptions-pane" data-subscriptions-pane="">
				<ErrorLine text="Subscriptions are available only to Pi owners." />
			</div>
		);
	}

	const activeAccount = state.accounts.find((a) => a.providerId === activeProviderId);

	return (
		<div className="subscriptions-root subscriptions-pane" data-subscriptions-pane="">
			<div className="subscriptions-pane-inner">
				<SubscriptionsPanelContent
					activeAccountId={activeAccount?.providerId}
					activeContextKey={`${session}:${conversation}:${activeProviderId ?? ""}`}
					compactRail={false}
					state={state}
				/>
			</div>
		</div>
	);
}

function SubscriptionsPanelContent({
	state,
	activeAccountId,
	activeContextKey,
	compactRail,
	onOpenPane,
}: {
	readonly state: SubscriptionPollState;
	readonly activeAccountId: ProviderId | undefined;
	readonly activeContextKey: string | null;
	readonly compactRail: boolean;
	readonly onOpenPane?: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const stackRef = useRef<HTMLDivElement>(null);

	const ordered = useMemo(
		() => orderAccountsByActive(state.accounts, activeAccountId),
		[state.accounts, activeAccountId],
	);

	const defaultOpenId = activeAccountId ?? (compactRail ? ordered[0]?.providerId : undefined);
	const showLegend = ordered.length > 0 && ordered.some((a) => (a.usage?.windows.length ?? 0) > 0);

	useLayoutEffect(() => {
		if (activeContextKey !== null && stackRef.current) {
			stackRef.current.scrollTop = 0;
		}
	}, [activeContextKey]);

	return (
		<>
			<header className="subscriptions-header">
				<span className="subscriptions-title">{t("title")}</span>
				<div className="subscriptions-actions">
					<output className="subscriptions-status">
						{state.loading ? t("checking") : state.error ? t("unavailable") : ""}
					</output>
					{onOpenPane ? (
						<IconButton
							aria-label={t("openPaneLabel")}
							density="compact"
							hierarchy="tertiary"
							onClick={onOpenPane}
							title={t("openPaneLabel")}
						>
							<DockToRightIcon />
						</IconButton>
					) : null}
					<IconButton
						aria-label={t("refreshLabel")}
						data-subscriptions-refresh=""
						density="compact"
						disabled={state.loading}
						hierarchy="tertiary"
						onClick={state.refresh}
						title={t("refreshLabel")}
					>
						<RefreshIcon />
					</IconButton>
				</div>
			</header>

			<div aria-busy={state.loading} className="subscriptions-stack" data-subscriptions-stack="" ref={stackRef}>
				{ordered.map((account) => (
					<SubscriptionAccountCard
						account={account}
						activeContextKey={activeContextKey}
						compactRail={compactRail}
						isActive={account.providerId === defaultOpenId}
						key={account.providerId}
						now={state.now}
					/>
				))}
				{ordered.length === 0 ? (
					<p className="subscriptions-empty">
						{state.loading ? t("checkingAccounts") : state.error ? t("couldNotCheck") : t("noAccounts")}
					</p>
				) : null}
			</div>

			{showLegend ? (
				<div className="subscriptions-legend" data-subscriptions-legend="">
					{t("legendPrefix")} <span className="subscription-ahead">{t("legendAhead")}</span> ·{" "}
					<span className="subscription-behind">{t("legendBehind")}</span>
				</div>
			) : null}
		</>
	);
}

type FactPair = readonly [string, string];

function quotaFacts(quota: ReportedAllowance, compact = false): FactPair[] {
	const entries: FactPair[] = [];
	if (quota.unlimited) {
		entries.push(["Allowance", "Unlimited"]);
	} else if (quota.remaining !== null || (quota.entitlement !== null && quota.entitlement > 0)) {
		const fmt = compact ? fmtCountCompact : (v: number) => numberFmt.format(v);
		const count = quota.remaining === null ? "Not reported" : fmt(quota.remaining);
		const total = quota.entitlement === null || quota.entitlement <= 0 ? "" : ` / ${fmt(quota.entitlement)}`;
		entries.push(["Remaining", `${count}${total}${quota.unit === "unknown" ? "" : ` ${quota.unit}`}`]);
	} else if (quota.remainingPercent === null) {
		entries.push(["Usage", "Not reported"]);
	}
	if (!compact && quota.remainingPercent !== null) {
		entries.push([
			"Remaining %",
			`${fmtPercent(quota.remainingPercent)}${quota.remainingPercentSource === "quantity-estimate" ? " (derived)" : ""}`,
		]);
	}
	if (quota.creditsUsed !== null) {
		entries.push([
			"Credits used",
			compact ? fmtCountCompact(quota.creditsUsed) : numberFmt.format(quota.creditsUsed),
		]);
	}
	if (quota.overagePermitted !== null || quota.overageCount !== null) {
		const parts = [
			quota.overagePermitted === null ? null : quota.overagePermitted ? "Permitted" : "Not permitted",
			quota.overageCount === null || quota.overageCount === 0 ? null : numberFmt.format(quota.overageCount),
		].filter((x): x is string => x !== null);
		entries.push(["Overage", parts.join(" · ")]);
	}
	return entries;
}

function FactList({ entries }: { readonly entries: readonly FactPair[] }) {
	if (entries.length === 0) return null;
	return (
		<dl className="subscription-facts">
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
		<span aria-label={view.tooltip} className="subscription-ring" role="img" style={view.style} title={view.tooltip}>
			{view.short}
		</span>
	);
}

function WindowDetailView({
	window: w,
	now,
	allowance,
	compact = false,
}: {
	readonly window: UsageWindow;
	readonly now: number;
	readonly allowance?: ReportedAllowance | undefined;
	readonly compact?: boolean | undefined;
}) {
	const detail = buildWindowView(w, now);
	const paceClass =
		detail.diff === null || Math.abs(detail.diff) < 60
			? undefined
			: detail.diff > 0
				? "subscription-ahead"
				: "subscription-behind";

	return (
		<div className="subscription-window" data-subscription-window={w.limitName}>
			<div className="subscription-window-title">
				<b>{detail.label}</b>
				<span>{fmtPercent(w.usedPercent)} used</span>
			</div>
			<div aria-label={detail.tooltip} className="subscription-bar" role="img" style={detail.style}>
				{detail.elapsed !== null ? <i aria-hidden="true" /> : null}
			</div>
			<div className="subscription-parts">
				<span>{detail.elapsedText}</span>
				<span title={w.resetsAt ? fmtTimestamp(w.resetsAt) : undefined}>{detail.resetText}</span>
				<span className={paceClass} title="Distance from an even spending schedule, not time left">
					{detail.pace}
				</span>
				<span title="Forecast at the average rate so far, ending at reset">{detail.forecast}</span>
			</div>
			{allowance ? <FactList entries={quotaFacts(allowance, compact)} /> : null}
		</div>
	);
}

function SubscriptionAccountCard({
	account,
	isActive,
	activeContextKey,
	compactRail,
	now,
}: {
	readonly account: SubscriptionAccount;
	readonly isActive: boolean;
	readonly activeContextKey: string | null;
	readonly compactRail: boolean;
	readonly now: number;
}) {
	const { t } = useMessages(messages);
	const disclosure = useRef<HTMLDetailsElement>(null);
	const appliedKeyRef = useRef<string | null>(null);

	useLayoutEffect(() => {
		if (!disclosure.current) return;
		if (appliedKeyRef.current !== activeContextKey) {
			appliedKeyRef.current = activeContextKey;
		}
		if (isActive) {
			disclosure.current.open = true;
		} else if (compactRail) {
			disclosure.current.open = false;
		}
	}, [isActive, activeContextKey, compactRail]);

	const [, subtitle, fallbackKind] = PROVIDER_META[account.provider];
	const markKind = account.thingKind ?? fallbackKind;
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
			className="subscription-account"
			data-subscription-account={account.providerId}
			data-subscription-active={isActive ? "" : undefined}
			data-subscription-provider={account.provider}
			open={isActive || !compactRail}
			ref={disclosure}
		>
			<summary>
				<DisclosureChevron />
				<span className="subscription-provider-mark">
					<ProviderMark kind={markKind} name={account.accountName} size="14px" />
				</span>
				<span className="subscription-name">
					{account.accountName} <small>· {usage?.plan || subtitle}</small>
				</span>
				<span className="subscription-indicators">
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
			<div className="subscription-account-body">
				{usage ? (
					<small className="subscription-checked">
						{account.stale ? "Last checked" : "Checked"} {fmtTimestamp(usage.checkedAt)}
					</small>
				) : null}
				{account.error ? <p className="subscription-error">{account.error}</p> : null}
				{shown.map((w, idx) => (
					<WindowDetailView
						allowance={quotaFor(w)}
						compact={compactRail}
						key={`${w.limitName}-${idx}`}
						now={now}
						window={w}
					/>
				))}
				<FactList entries={info} />
				{unused.length > 0 ? (
					<details className="subscription-subfold">
						<summary>
							<DisclosureChevron />
							<span>{t("unusedLimits", unused.length)}</span>
						</summary>
						{unused.map((w, idx) => (
							<WindowDetailView
								allowance={quotaFor(w)}
								compact={compactRail}
								key={`${w.limitName}-${idx}`}
								now={now}
								window={w}
							/>
						))}
					</details>
				) : null}
				{other.length > 0 ? (
					<details className="subscription-subfold">
						<summary>
							<DisclosureChevron />
							<span>{t("otherAllowances")}</span>
						</summary>
						{other.map((quota) => (
							<div className="subscription-window" key={quota.quotaId}>
								<b>{quota.label}</b>
								<FactList entries={quotaFacts(quota, compactRail)} />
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

function SubscriptionsPreferenceSection() {
	const { t } = useMessages(messages);
	const [railShown, setRailShown] = usePreference(RailPanelPreference);
	const action = useAction();
	return (
		<Stack
			data-subscriptions-settings=""
			gap="small"
			style={{ paddingBlockStart: "var(--semantic-dimension-space-padding-medium)" }}
		>
			<RowNote>{t("sectionLead")}</RowNote>
			<RowList>
				<CheckRow
					checked={railShown}
					data={{ "data-subscriptions-rail-checkbox": "" }}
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
