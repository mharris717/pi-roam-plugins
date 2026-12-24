// The shown tab, live: its pictures drawn on a canvas as they come, and the person's pointer, wheel, keys and text sent
// back while they may drive. Keys go through a hidden text field, so a phone's keyboard opens and compositions and
// pastes arrive as text. On a touch screen a tap clicks and a drag scrolls.

import type { ConnectionState } from "@earendil-works/pi-roam/v1";
import {
	CommandScope,
	ErrorLine,
	type Held,
	useAction,
	useCommandTakes,
	useErrorText,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./browser.module.css";
import { type BrowserKind, type Notice, VIEWPORT } from "./contract.ts";
import { messages } from "./messages.ts";
import type { WatchInput } from "./own.ts";
import { keyOf, modifiersOf, placeIn } from "./page-input.ts";
import { WatchSocket } from "./watch-socket.ts";

/** What the browser's view reads of it. */
export const BROWSER_READ = ["status", "problem", "tabs"] as const;

/** A managed browser as its view holds it. */
export type HeldBrowser = Held<typeof BrowserKind.contract, typeof BROWSER_READ>;

/** How far a finger may stray and still tap, in CSS pixels. */
const TAP_SLOP = 10;

/** How soon after a press the next one in its place counts as the same click. */
const DOUBLE_MS = 500;

const BUTTONS = ["left", "middle", "right"] as const;

/** What a page asked, and that it was settled without the person. */
const NOTICES = {
	alert: "noticeAlert",
	question: "noticeQuestion",
	download: "noticeDownload",
	upload: "noticeUpload",
} as const satisfies Record<Notice["kind"], string>;

/** The live view: see the file's head. `drives`: the person's input is sent. */
export function LiveView({ held, drives }: { readonly held: HeldBrowser; readonly drives: boolean }) {
	const { t } = useMessages(messages);
	const notice = held.data.tabs.find(({ active }) => active)?.notice ?? null;
	const errorText = useErrorText();
	const canvas = useRef<HTMLCanvasElement>(null);
	const field = useRef<HTMLTextAreaElement>(null);
	const socket = useRef<WatchSocket | undefined>(undefined);
	const [state, setState] = useState<ConnectionState>("connecting");
	const [drawn, setDrawn] = useState(false);
	const [refusal, setRefusal] = useState<{ readonly error: unknown }>();
	// The run of the language now, for an address the connection asks later.
	const { overlap } = useAction(held);
	const latestRun = useRef(overlap);
	useLayoutEffect(() => {
		latestRun.current = overlap;
	});
	const watch = held.can.read?.watchSocket;
	const latestWatch = useRef(watch);
	useLayoutEffect(() => {
		latestWatch.current = watch;
	});
	useEffect(() => {
		// The newest picture only: one that came while another was decoded takes its turn, those between are dropped.
		let next: ArrayBuffer | undefined;
		let drawing = false;
		let gone = false;
		const draw = async () => {
			if (drawing) return;
			drawing = true;
			while (next !== undefined && !gone) {
				const jpeg = next;
				next = undefined;
				const picture = await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" })).catch(() => undefined);
				if (picture === undefined || gone) continue;
				canvas.current?.getContext("2d")?.drawImage(picture, 0, 0, VIEWPORT.width, VIEWPORT.height);
				picture.close();
				setDrawn(true);
			}
			drawing = false;
		};
		const connected = new WatchSocket(
			(ctx) => latestWatch.current!({}, ctx),
			() => latestRun.current,
			{
				onFrame: (jpeg) => {
					next = jpeg;
					void draw();
				},
				onBlank: () => {
					next = undefined;
					setDrawn(false);
				},
				onState: setState,
				onRefused: (error) => setRefusal({ error }),
			},
		);
		socket.current = connected;
		return () => {
			gone = true;
			connected.stop();
			socket.current = undefined;
		};
	}, []);
	useInput(canvas, field, drives, (input) => socket.current?.send(input));
	return (
		<CommandScope keeps="control-keys">
			<div className={styles.stage} data-browser-live={refusal === undefined ? state : "refused"}>
				<canvas
					aria-label={t("live")}
					className={styles.screen}
					data-browser-screen={drawn ? "drawn" : "empty"}
					data-drives={drives ? "" : undefined}
					height={VIEWPORT.height}
					ref={canvas}
					role="img"
					width={VIEWPORT.width}
				/>
				<textarea
					aria-label={t("typeHere")}
					autoCapitalize="off"
					autoComplete="off"
					autoCorrect="off"
					className={styles.field}
					data-browser-input=""
					readOnly={!drives}
					ref={field}
					spellCheck={false}
					tabIndex={drives ? 0 : -1}
				/>
				{drawn || refusal !== undefined ? null : (
					<p aria-live="polite" className={styles.note}>
						{t("connecting")}
					</p>
				)}
				<div aria-live="polite" className={styles.notices}>
					{notice === null ? null : (
						<p className={styles.notice} data-browser-notice={notice.kind}>
							{notice.kind === "upload" ? t("noticeUpload") : t(NOTICES[notice.kind], notice.text)}
						</p>
					)}
				</div>
			</div>
			<ErrorLine text={refusal === undefined ? undefined : errorText(refusal.error)} />
		</CommandScope>
	);
}

/** Sends what the person does on `canvas` and types in `field`, while `drives`. */
function useInput(
	canvas: { readonly current: HTMLCanvasElement | null },
	field: { readonly current: HTMLTextAreaElement | null },
	drives: boolean,
	send: (input: WatchInput) => void,
): void {
	const takes = useCommandTakes();
	const latest = useRef({ send, takes });
	useLayoutEffect(() => {
		latest.current = { send, takes };
	});
	useEffect(() => {
		const screen = canvas.current;
		const input = field.current;
		if (!drives || screen === null || input === null) return;
		const say = (each: WatchInput) => latest.current.send(each);
		const until = new AbortController();
		const on = { signal: until.signal };
		const active = { signal: until.signal, passive: false };
		const place = (event: MouseEvent) => placeIn(screen.getBoundingClientRect(), event);
		let last = { at: 0, x: 0, y: 0, clicks: 0 };
		/** How many clicks a press at `x`, `y` now makes. */
		const clicksAt = (x: number, y: number) => {
			const now = performance.now();
			const again = now - last.at < DOUBLE_MS && Math.abs(x - last.x) < 5 && Math.abs(y - last.y) < 5;
			last = { at: now, x, y, clicks: again && last.clicks < 3 ? last.clicks + 1 : 1 };
			return last.clicks;
		};
		let finger: { readonly id: number; x: number; y: number; scrolls: boolean } | undefined;
		// A move per frame at most: the browser draws no more than that anyway.
		let move: WatchInput | undefined;
		let frame = 0;
		const flush = () => {
			cancelAnimationFrame(frame);
			frame = 0;
			if (move !== undefined) say(move);
			move = undefined;
		};
		screen.addEventListener(
			"pointerdown",
			(event) => {
				screen.setPointerCapture(event.pointerId);
				if (event.pointerType === "touch") {
					finger ??= { id: event.pointerId, x: event.clientX, y: event.clientY, scrolls: false };
					return;
				}
				flush();
				const { x, y } = place(event);
				const button = BUTTONS[event.button] ?? "none";
				const press = { button, buttons: event.buttons, clicks: clicksAt(x, y), modifiers: modifiersOf(event) };
				say({ type: "pointer", does: "down", x, y, ...press });
			},
			on,
		);
		screen.addEventListener(
			"pointermove",
			(event) => {
				if (event.pointerType === "touch") {
					if (finger?.id !== event.pointerId) return;
					const dx = finger.x - event.clientX;
					const dy = finger.y - event.clientY;
					if (!finger.scrolls && Math.hypot(dx, dy) < TAP_SLOP) return;
					finger = { id: finger.id, x: event.clientX, y: event.clientY, scrolls: true };
					const scale = VIEWPORT.width / screen.getBoundingClientRect().width;
					say({ type: "wheel", ...place(event), dx: dx * scale, dy: dy * scale, modifiers: 0 });
					return;
				}
				const held =
					event.buttons & 1 ? "left" : event.buttons & 2 ? "right" : event.buttons & 4 ? "middle" : "none";
				const holds = { button: held, buttons: event.buttons, clicks: 0, modifiers: modifiersOf(event) } as const;
				move = { type: "pointer", does: "move", ...place(event), ...holds };
				if (frame === 0) frame = requestAnimationFrame(flush);
			},
			on,
		);
		screen.addEventListener(
			"pointerup",
			(event) => {
				const { x, y } = place(event);
				if (event.pointerType === "touch") {
					if (finger?.id !== event.pointerId) return;
					const tapped = !finger.scrolls;
					finger = undefined;
					if (!tapped) return;
					const tap = { x, y, button: "left", clicks: clicksAt(x, y), modifiers: 0 } as const;
					say({ type: "pointer", does: "down", buttons: 1, ...tap });
					say({ type: "pointer", does: "up", buttons: 0, ...tap });
					return;
				}
				flush();
				const button = BUTTONS[event.button] ?? "none";
				const release = { button, buttons: event.buttons, clicks: last.clicks, modifiers: modifiersOf(event) };
				say({ type: "pointer", does: "up", x, y, ...release });
			},
			on,
		);
		screen.addEventListener(
			"pointercancel",
			() => {
				finger = undefined;
			},
			on,
		);
		// On click, not on the press: the press's default would take the focus away again.
		screen.addEventListener("click", () => input.focus({ preventScroll: true }), on);
		screen.addEventListener("contextmenu", (event) => event.preventDefault(), on);
		screen.addEventListener(
			"wheel",
			(event) => {
				event.preventDefault();
				// Lines and pages, as some mice count, in pixels.
				const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? VIEWPORT.height : 1;
				const clamp = (delta: number) => Math.min(Math.max(delta * unit, -10_000), 10_000);
				const turned = { dx: clamp(event.deltaX), dy: clamp(event.deltaY), modifiers: modifiersOf(event) };
				say({ type: "wheel", ...place(event), ...turned });
			},
			active,
		);
		const pastes = (event: KeyboardEvent) =>
			(event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "v";
		input.addEventListener(
			"keydown",
			(event) => {
				// A key of the page's own commands stays the page's; a paste arrives as text.
				if (latest.current.takes(event) || pastes(event)) return;
				const key = keyOf(event, "down");
				if (key === undefined) return;
				event.preventDefault();
				say(key);
			},
			on,
		);
		input.addEventListener(
			"keyup",
			(event) => {
				const key = keyOf(event, "up");
				if (key !== undefined && !pastes(event)) say(key);
			},
			on,
		);
		const typed = () => {
			const text = input.value.slice(0, 20_000);
			input.value = "";
			if (text !== "") say({ type: "text", text });
		};
		input.addEventListener(
			"input",
			(event) => {
				if (!(event as InputEvent).isComposing) typed();
			},
			on,
		);
		input.addEventListener("compositionend", typed, on);
		return () => {
			until.abort();
			cancelAnimationFrame(frame);
		};
	}, [canvas, field, drives]);
}
