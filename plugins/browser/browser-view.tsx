// A managed browser's view: its tabs, its address bar and the shown tab live below them (`live-view.tsx`). A person who
// may only watch gets the picture and the tabs' names, nothing to press.

import { Button, EmptyState, Input } from "@earendil-works/elanor-react";
import {
	AddIcon,
	ArrowBackIcon,
	ChevronRightIcon,
	CloseSmallIcon,
	ErrorLine,
	RefreshIcon,
	StopCircleIcon,
	type ThingViewProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, useState } from "react";
import styles from "./browser.module.css";
import type { BrowserKind } from "./contract.ts";
import { BrowserIcon } from "./icon.tsx";
import { type BROWSER_READ, LiveView } from "./live-view.tsx";
import { messages } from "./messages.ts";
import { PageButton } from "./page-button.tsx";
import { addressTyped } from "./page-input.ts";

type BrowserProps = ThingViewProps<typeof BrowserKind, typeof BROWSER_READ>;

/** The view: see the file's head. */
export function BrowserScreen({ held }: BrowserProps) {
	const { t } = useMessages(messages);
	const { status, problem } = held.data;
	const control = held.can.control;
	const action = useAction(held);
	if (status !== "running") {
		return (
			<div className={styles.browser} data-browser={status}>
				<EmptyState.Root className={styles.empty}>
					<EmptyState.Illustration>
						<BrowserIcon size={40} />
					</EmptyState.Illustration>
					<EmptyState.Body>
						<EmptyState.Copy>
							<EmptyState.Title level={2}>{t(status === "starting" ? "starting" : "stopped")}</EmptyState.Title>
							{problem === null ? null : (
								<EmptyState.Description data-browser-problem="">{problem}</EmptyState.Description>
							)}
						</EmptyState.Copy>
						{control === undefined || status === "starting" ? null : (
							<Button
								data-browser-start=""
								onClick={() => action.run((ctx) => control.start({}, ctx))}
								pending={action.pending}
							>
								{t("start")}
							</Button>
						)}
					</EmptyState.Body>
				</EmptyState.Root>
				<ErrorLine text={problem === null ? action.error : undefined} />
			</div>
		);
	}
	return (
		<div className={styles.browser} data-browser={status}>
			<Tabs held={held} />
			{control === undefined ? null : <AddressBar held={held} />}
			<LiveView drives={control !== undefined} held={held} />
			{control === undefined ? (
				<p className={styles.watching} data-browser-watching="">
					{t("watchingOnly")}
				</p>
			) : null}
		</div>
	);
}

/** The tabs, the shown one marked; with Control, a press shows one and each can be closed. */
function Tabs({ held }: Pick<BrowserProps, "held">) {
	const { t } = useMessages(messages);
	const control = held.can.control;
	const action = useAction(held);
	return (
		<>
			<div className={styles.tabs} data-alone={control === undefined ? "" : undefined} data-browser-tabs="">
				{held.data.tabs.map(({ tab, title, url, active, loading }) => {
					const name = url === "about:blank" || title === "" ? t("untitled") : title;
					return (
						<div
							className={styles.tab}
							data-active={active ? "" : undefined}
							data-loading={loading ? "" : undefined}
							key={tab}
						>
							<button
								aria-current={active ? "page" : undefined}
								className={styles.tabName}
								data-browser-tab={active ? "active" : ""}
								disabled={control === undefined}
								onClick={() => void action.overlap((ctx) => control!.showTab({ tab }, ctx))}
								title={url}
								type="button"
							>
								{name}
							</button>
							{control === undefined ? null : (
								<PageButton
									data={{ "data-browser-close-tab": "" }}
									label={t("closeTab", name)}
									onClick={() => void action.overlap((ctx) => control.closeTab({ tab }, ctx))}
								>
									<CloseSmallIcon />
								</PageButton>
							)}
						</div>
					);
				})}
				{control === undefined ? null : (
					<PageButton
						data={{ "data-browser-new-tab": "" }}
						label={t("newTab")}
						onClick={() => void action.run((ctx) => control.openTab({}, ctx))}
					>
						<AddIcon />
					</PageButton>
				)}
			</div>
			<ErrorLine text={action.error} />
		</>
	);
}

/** Back, forward, reload, the address and Stop: for a person with Control. */
function AddressBar({ held }: Pick<BrowserProps, "held">) {
	const { t } = useMessages(messages);
	const control = held.can.control!;
	const action = useAction(held);
	const shown = held.data.tabs.find(({ active }) => active);
	const address = shown === undefined || shown.url === "about:blank" ? "" : shown.url;
	// What the person types, until they send or leave it; the tab's own address otherwise.
	const [typed, setTyped] = useState<string>();
	const go = (event: FormEvent) => {
		event.preventDefault();
		const url = addressTyped(typed ?? address);
		if (url === undefined) return;
		void action.overlap((ctx) => control.navigate({ url }, ctx));
		setTyped(undefined);
		(document.activeElement as HTMLElement | null)?.blur();
	};
	const travel = (to: "back" | "forward" | "reload") => void action.overlap((ctx) => control.travel({ to }, ctx));
	const wrong = typed !== undefined && typed.trim() !== "" && addressTyped(typed) === undefined;
	return (
		<>
			<form className={styles.bar} onSubmit={go}>
				<PageButton data={{ "data-browser-back": "" }} label={t("back")} onClick={() => travel("back")}>
					<ArrowBackIcon />
				</PageButton>
				<PageButton data={{ "data-browser-forward": "" }} label={t("forward")} onClick={() => travel("forward")}>
					<ChevronRightIcon />
				</PageButton>
				<PageButton data={{ "data-browser-reload": "" }} label={t("reload")} onClick={() => travel("reload")}>
					<RefreshIcon />
				</PageButton>
				<Input
					aria-invalid={wrong}
					aria-label={t("addressBar")}
					autoCapitalize="off"
					autoComplete="off"
					className={styles.address}
					data-browser-address=""
					enterKeyHint="go"
					inputMode="url"
					onBlur={() => setTyped(undefined)}
					onFocus={(event) => event.currentTarget.select()}
					onValueChange={(next: string) => setTyped(next)}
					placeholder={t("homePlaceholder")}
					spellCheck={false}
					value={typed ?? address}
				/>
				<PageButton
					data={{ "data-browser-stop": "" }}
					label={t("stop")}
					onClick={() => void action.overlap((ctx) => control.stop({}, ctx))}
				>
					<StopCircleIcon />
				</PageButton>
			</form>
			<ErrorLine text={action.error} />
		</>
	);
}
