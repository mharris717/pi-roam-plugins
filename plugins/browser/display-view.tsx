// A remote display's view: the VNC server's screen drawn by noVNC over the plugin's bridge, which signs in for it. A
// person watches until they turn Control on, so a pointer crossing the screen moves nothing there by accident; the
// server holds back the input of those without Control whatever the page does.

import { Button, SelectionControlAndLabel, Switch } from "@earendil-works/elanor-react";
import {
	CommandScope,
	KeyboardIcon,
	RestartAltIcon,
	type ThingViewProps,
	useAction,
	useErrorText,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import RfbModule from "@novnc/novnc/lib/rfb.js";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import styles from "./browser.module.css";
import type { DisplayKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { CLOSE_AGAIN, CLOSE_DISPLAY, DISPLAY_REASONS, type DisplayReason } from "./own.ts";
import { PageButton } from "./page-button.tsx";
import { socketUrl } from "./watch-socket.ts";

/** What the display's view reads of it. */
export const DISPLAY_READ = ["address"] as const;

type DisplayProps = ThingViewProps<typeof DisplayKind, typeof DISPLAY_READ>;

/** noVNC's viewer: its CommonJS module's default, which a bundler may hand over as the module itself. */
const Rfb = (RfbModule as unknown as { default?: typeof RfbModule }).default ?? RfbModule;

type Viewer = InstanceType<typeof RfbModule>;

/** How the connection goes: `lost` with why, when the server said. */
type Connection =
	| { readonly kind: "connecting" | "connected" }
	| { readonly kind: "lost"; readonly reason?: DisplayReason; readonly error?: unknown };

/** The keysyms of what a phone's keyboard sends as edits, not characters. */
const BACKSPACE = 0xff08;
const RETURN = 0xff0d;
const SHIFT = 0xffe1;

/** The marks a US keyboard types with Shift, as most displays are set up. */
const SHIFTED = '~!@#$%^&*()_+{}|:"<>?';

/** The view: see the file's head. */
export function DisplayScreen({ held }: DisplayProps) {
	const { t } = useMessages(messages);
	const errorText = useErrorText();
	const { host, port } = held.data.address;
	const mayControl = held.can.control !== undefined;
	const screen = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLTextAreaElement>(null);
	const viewer = useRef<Viewer | undefined>(undefined);
	const [connection, setConnection] = useState<Connection>({ kind: "connecting" });
	const [attempt, setAttempt] = useState(0);
	const [wanted, setWanted] = useState(false);
	const controls = wanted && mayControl;
	const action = useAction(held);
	const address = useEffectEvent(() => action.overlap((ctx) => held.can.read!.screenSocket({}, ctx)));
	const opened = useEffectEvent((rfb: Viewer) => {
		rfb.viewOnly = !controls;
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is each try the person asks for
	useEffect(() => {
		let gone = false;
		let rfb: Viewer | undefined;
		let retry: ReturnType<typeof setTimeout> | undefined;
		setConnection({ kind: "connecting" });
		void address().then((answer) => {
			if (gone) return;
			if (answer.kind === "failed") {
				setConnection({ kind: "lost", error: answer.error });
				return;
			}
			const socket = new WebSocket(socketUrl(answer.value.url, location));
			socket.addEventListener("close", ({ code, reason }) => {
				if (gone) return;
				// The access changed (a role, a restart of the plugin): asked again, once a moment passed.
				if (code === CLOSE_AGAIN) retry = setTimeout(() => setAttempt((now) => now + 1), 500);
				else setConnection({ kind: "lost", ...(code === CLOSE_DISPLAY ? { reason: reasonOf(reason) } : {}) });
			});
			rfb = new Rfb(screen.current!, socket, { shared: true });
			rfb.scaleViewport = true;
			rfb.showDotCursor = true;
			rfb.background = "transparent";
			// Under the bar, as the browser's picture is: a phone's keyboard covers the lower half.
			screen.current!.querySelector("canvas")!.style.margin = "0 auto auto";
			opened(rfb);
			rfb.addEventListener("connect", () => {
				if (!gone) setConnection({ kind: "connected" });
			});
			viewer.current = rfb;
		});
		return () => {
			gone = true;
			clearTimeout(retry);
			viewer.current = undefined;
			rfb?.disconnect();
		};
	}, [attempt]);
	useLayoutEffect(() => {
		if (viewer.current !== undefined) viewer.current.viewOnly = !controls;
	}, [controls]);
	const connected = connection.kind === "connected";
	return (
		<div className={styles.browser} data-display={connection.kind}>
			<div className={styles.bar}>
				<span className={styles.place} data-display-address="">
					{host.includes(":") ? `[${host}]` : host}:{port}
				</span>
				{mayControl ? (
					<>
						<PageButton
							data={{ "data-display-keyboard": "" }}
							disabled={!controls || !connected}
							label={t("keyboard")}
							onClick={() => field.current?.focus()}
						>
							<KeyboardIcon />
						</PageButton>
						<PageButton
							data={{ "data-display-reset": "" }}
							disabled={!controls || !connected}
							label={t("sendReset")}
							onClick={() => viewer.current?.sendCtrlAltDel()}
						>
							<RestartAltIcon />
						</PageButton>
						<SelectionControlAndLabel
							title={t("controlNote")}
							className={styles.control}
							control={
								<Switch.Root
									checked={controls}
									data-display-control=""
									onCheckedChange={(on: boolean) => {
										setWanted(on);
										if (on) viewer.current?.focus({ preventScroll: true });
									}}
								>
									<Switch.Thumb />
								</Switch.Root>
							}
						>
							{t("control")}
						</SelectionControlAndLabel>
					</>
				) : null}
			</div>
			<CommandScope keeps="control-keys">
				<div className={styles.stage}>
					<section
						aria-label={t("displayLive")}
						className={styles.display}
						data-display-screen={connection.kind}
						ref={screen}
					/>
					<textarea
						aria-label={t("typeHere")}
						autoCapitalize="off"
						autoComplete="off"
						autoCorrect="off"
						className={styles.field}
						onInput={({ currentTarget }) => {
							for (const character of currentTarget.value) type(viewer.current, character);
							currentTarget.value = "";
						}}
						onKeyDown={({ key }) => {
							if (key === "Backspace") viewer.current?.sendKey(BACKSPACE, "Backspace");
						}}
						readOnly={!controls}
						ref={field}
						spellCheck={false}
						tabIndex={-1}
					/>
					{connected ? null : (
						<div aria-live="polite" className={styles.note}>
							{connection.kind === "lost" ? (
								<>
									<p data-display-lost="">
										{connection.error === undefined
											? t(connection.reason ?? "disconnected")
											: errorText(connection.error)}
									</p>
									<Button
										data-display-reconnect=""
										hierarchy="secondary"
										onClick={() => setAttempt((now) => now + 1)}
									>
										{t("reconnect")}
									</Button>
								</>
							) : (
								<p>{t("connecting")}</p>
							)}
						</div>
					)}
				</div>
			</CommandScope>
			{mayControl ? null : (
				<p className={styles.watching} data-display-watching="">
					{t("watchingOnly")}
				</p>
			)}
		</div>
	);
}

/**
 * Types `character` on the display: its keysym is its Latin-1 code, or its Unicode one above that. Shift goes with what a
 * keyboard types with it, for displays that look up the key of a keysym and leave its Shift out (x0vncserver).
 */
function type(rfb: Viewer | undefined, character: string): void {
	if (rfb === undefined) return;
	const point = character.codePointAt(0)!;
	const shifted = character !== character.toLowerCase() || SHIFTED.includes(character);
	if (shifted) rfb.sendKey(SHIFT, "ShiftLeft", true);
	rfb.sendKey(character === "\n" ? RETURN : point < 0x100 ? point : 0x01000000 + point, null);
	if (shifted) rfb.sendKey(SHIFT, "ShiftLeft", false);
}

function reasonOf(reason: string): DisplayReason | undefined {
	return DISPLAY_REASONS.find((each) => each === reason);
}
