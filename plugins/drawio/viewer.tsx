// The diagram viewer: a `.drawio`, `.dio` or `.drawio.svg` file in the draw.io editor, in the File pane. The editor runs
// in a sandboxed frame with an origin of its own; it gets the diagram and gives it back as messages (`editor-frame.ts`), and the
// file is read and written as the person themselves (`file-port.ts`), kept in step both ways (`sync.ts`). With Read
// alone it is draw.io's viewer. An SVG that holds no diagram shows as the picture it is.

import { Button, IconButton, Tabs, Text } from "@earendil-works/elanor-react";
import { Files } from "@earendil-works/pi-roam/v1/files";
import {
	ErrorLine,
	type Held,
	useAction,
	useHeld,
	useMessages,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import type { FileViewerProps, ViewedFile } from "@earendil-works/pi-roam/v1/web/files";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { FRAME_SANDBOX, frameAddress } from "./editor-address.ts";
import { type FramePort, openEditor } from "./editor-frame.ts";

import { type FilePlace, filePort, placeOf } from "./file-port.ts";
import { messages } from "./messages.ts";
import { type DiagramPage, DiagramSync, type EditorPort, LOOK_EVERY, type SyncState } from "./sync.ts";
import styles from "./viewer.module.css";

/** How long the editor has to come up before its absence is said, in milliseconds. */
const UP_WITHIN = 20_000;

/** How often the file is looked at after a look that failed, in milliseconds. */
const RETRY_EVERY = 10_000;

const ACCESS = ["access"] as const;

/** A reader's zoom buttons, each drawn by its path. */
const ZOOMS = [
	{ action: "zoomOut", label: "zoomOut", path: "M4 10h12" },
	{ action: "zoomIn", label: "zoomIn", path: "M4 10h12M10 4v12" },
	{ action: "smartFit", label: "zoomFit", path: "M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" },
] as const;

/** The plugin's texts in the reader's language. */
function useTexts() {
	return useMessages(messages);
}

/** Diagram file `file` (see the file's head). */
export function DiagramViewer({ file, onStatus }: FileViewerProps) {
	const place = usePlace(file, onStatus);
	const files = useHeld(Files, place, ACCESS);
	const why = files.kind === "failed" ? files.error : undefined;
	const refused = files.kind === "unavailable";
	const { t } = useTexts();
	useEffect(() => {
		if (why !== undefined) onStatus({ kind: "failed", text: why });
		else if (refused) onStatus({ kind: "failed", text: t("refused") });
	}, [why, refused, onStatus, t]);
	const access = files.kind === "ready" ? files.held.data.access.kind : undefined;
	if (files.kind !== "ready") return null;
	const editable = access === "use";
	return <Diagram editable={editable} file={file} files={files.held} key={`${editable}`} onStatus={onStatus} />;
}

/** The place `file` is at, asked once per path. */
function usePlace(file: ViewedFile, onStatus: FileViewerProps["onStatus"]): FilePlace | undefined {
	const { t } = useTexts();
	const { overlap } = useAction();
	const [found, setFound] = useState<{ readonly path: string; readonly place: FilePlace }>();
	const ask = useEffectEvent(async (path: string) => {
		const answer = await overlap((ctx) => file.url("once", ctx));
		const place = answer.kind === "done" ? placeOf(answer.value) : undefined;
		if (place !== undefined) setFound({ path, place });
		else onStatus({ kind: "failed", text: answer.kind === "failed" ? answer.error : t("refused") });
	});
	useEffect(() => void ask(file.path), [file.path]);
	return found?.path === file.path ? found.place : undefined;
}

function Diagram(props: {
	readonly file: ViewedFile;
	readonly files: Held<typeof Files, typeof ACCESS>;
	readonly editable: boolean;
	readonly onStatus: FileViewerProps["onStatus"];
}) {
	const { file, files, editable, onStatus } = props;
	const { t, locale } = useTexts();
	const { overlap } = useAction(files);
	const frame = useRef<HTMLIFrameElement>(null);
	const [state, setState] = useState<SyncState>({ kind: "loading" });
	const [late, setLate] = useState(false);
	/** Whether the editor has shown the diagram: without one it says it loads. */
	const [shown, setShown] = useState(false);
	const [pages, setPages] = useState<readonly DiagramPage[]>([]);
	const [chosen, setChosen] = useState<string>();
	const sync = useRef<DiagramSync>(undefined);
	const editor = useRef<EditorPort & FramePort>(undefined);
	/** Whether the editor came up while another view showed: it gets the diagram once it has a size to lay it out in. */
	const waits = useRef(false);
	// The frame's address is chosen once: another width or language would load the editor anew.
	const narrow = useNarrowViewport();
	const dark = useDark();
	const [src] = useState(() => frameAddress({ editable, narrow, dark, locale }));
	useEffect(() => editor.current?.setDark(dark), [dark]);
	const { path } = file;
	const { stem, svg } = nameOf(file.name);
	const text = useEffectEvent((key: "refused" | "noAnswer") => t(key));
	const port = useEffectEvent(() =>
		filePort(
			files,
			path,
			async (call) => {
				const answer = await overlap(call);
				if (answer.kind === "failed") throw new Error(answer.error);
				return answer.value;
			},
			() => text("refused"),
		),
	);
	const plain = state.kind === "plain";
	const isDark = useEffectEvent(() => dark);
	const heard = useEffectEvent((now: SyncState) => {
		setState(now);
		if (now.kind === "saved") setShown(true);
		const next = sync.current?.pages ?? [];
		if (now.kind === "saved" && !samePages(pages, next)) setPages(next);
	});
	// Before the frame can say it is up: both are there from the commit that shows it.
	useLayoutEffect(() => {
		const made = new DiagramSync({ file: port(), editable, blank: svg ? "svg" : "xml", onState: heard });
		sync.current = made;
		// The file is read while the editor still loads: a broken one, or a plain picture, says so at once.
		void made.look();
		return () => void made.close();
	}, [editable, svg]);
	useLayoutEffect(() => {
		if (plain) return;
		const timer = setTimeout(() => setLate(true), UP_WITHIN);
		const close = openEditor({
			frame: frame.current!,
			editable,
			name: stem,
			onReady: (up) => {
				clearTimeout(timer);
				setLate(false);
				editor.current = up;
				up.setDark(isDark());
				if (displayed(frame.current)) sync.current?.attach(up);
				else waits.current = true;
			},
			onEdit: (xml) => sync.current?.edited(xml),
			noAnswer: () => text("noAnswer"),
		});
		return () => {
			clearTimeout(timer);
			close();
		};
	}, [plain, editable, stem]);
	// Looked at on a clock while the page shows, and at once when the File pane reads the file anew.
	const failed = state.kind === "failed";
	useEffect(() => {
		const timer = setInterval(
			() => {
				if (document.visibilityState === "visible" && displayed(frame.current)) void sync.current?.look();
			},
			failed ? RETRY_EVERY : LOOK_EVERY,
		);
		return () => clearInterval(timer);
	}, [failed]);
	useEffect(() => {
		if (file.path === path && displayed(frame.current)) void sync.current?.look();
	}, [file, path]);
	// Behind another view of the file nothing new is shown (draw.io can't place a diagram in no size): it is caught up on
	// as the editor shows again.
	const comeBack = useEffectEvent(() => {
		if (waits.current && editor.current !== undefined) sync.current?.attach(editor.current);
		else void sync.current?.look();
		waits.current = false;
	});
	useEffect(() => {
		if (plain) return;
		let before = displayed(frame.current);
		const sized = new ResizeObserver(() => {
			const now = displayed(frame.current);
			if (now && !before) comeBack();
			before = now;
		});
		sized.observe(frame.current!);
		return () => sized.disconnect();
	}, [plain]);
	useEffect(() => {
		if (!plain) onStatus({ kind: "shown" });
	}, [plain, onStatus]);
	const turn = (page: string) => {
		setChosen(page);
		editor.current?.turnTo(page);
		if (editor.current !== undefined) sync.current?.attach(editor.current);
	};
	const retry = useCallback(() => void sync.current?.look(), []);
	if (plain) return <PlainPicture file={file} onStatus={onStatus} read={state} />;
	const problem = problemOf(state, editable, t) ?? (late ? t("noEditor") : undefined);
	const line = !editable
		? t("viewOnly")
		: state.kind === "loading"
			? t("opening")
			: state.kind === "saving"
				? t("saving")
				: state.kind === "saved"
					? t("saved")
					: undefined;
	return (
		<div className={styles.viewer} data-drawio-state={state.kind} data-drawio-viewer="">
			<div className={styles.status}>
				{line === undefined || (problem !== undefined && editable) ? null : (
					<Text className={styles.note} data-drawio-status="" role="status">
						{line}
					</Text>
				)}
				<ErrorLine text={problem} />
				{/* The editor has its own pages and zoom; the viewer's hide until the pointer moves. */}
				{editable || pages.length < 2 ? null : (
					<Tabs.Root
						className={styles.pages}
						onValueChange={(page) => turn(page as string)}
						value={(pages.find(({ id }) => id === chosen) ?? pages[0]!).id}
					>
						<Tabs.List aria-label={t("pages")}>
							{pages.map(({ id, name }) => (
								<Tabs.Tab data-drawio-page={id} key={id} value={id}>
									{name}
								</Tabs.Tab>
							))}
							<Tabs.Indicator />
						</Tabs.List>
					</Tabs.Root>
				)}
				{editable || !shown ? null : (
					<div className={styles.zoom}>
						{ZOOMS.map(({ action, label, path }) => (
							<IconButton
								aria-label={t(label)}
								data-drawio-zoom={action}
								density="compact"
								hierarchy="tertiary"
								key={action}
								onClick={() => editor.current?.run(action)}
								title={t(label)}
							>
								<svg aria-hidden="true" fill="none" height="20" viewBox="0 0 20 20" width="20">
									<path d={path} stroke="currentColor" strokeWidth="1.5" />
								</svg>
							</IconButton>
						))}
					</div>
				)}
				{failed ? (
					<Button data-drawio-retry="" density="compact" hierarchy="secondary" onClick={retry}>
						{t("retry")}
					</Button>
				) : null}
			</div>
			<iframe
				allow="clipboard-read; clipboard-write; fullscreen"
				className={styles.frame}
				data-blank={!shown && (state.kind === "broken" || state.kind === "gone") ? "" : undefined}
				data-drawio-frame=""
				data-narrow={narrow ? "" : undefined}
				ref={frame}
				referrerPolicy="no-referrer"
				sandbox={FRAME_SANDBOX}
				src={src}
				title={t("editorTitle", file.name)}
			/>
		</div>
	);
}

/** Whether `frame` is laid out: not while the File pane shows another view of the file. */
function displayed(frame: HTMLIFrameElement | null): boolean {
	return frame === null || (frame.checkVisibility?.() ?? true);
}

/** The scheme Pi Roam shows in: the person's Theme preference, else the system's. */
const SYSTEM_DARK = "(prefers-color-scheme: dark)";

function isDarkNow(): boolean {
	const chosen = document.documentElement.dataset["colorScheme"];
	return chosen === undefined ? matchMedia(SYSTEM_DARK).matches : chosen === "dark";
}

function onDarkChange(changed: () => void): () => void {
	const system = matchMedia(SYSTEM_DARK);
	system.addEventListener("change", changed);
	const chosen = new MutationObserver(changed);
	chosen.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-scheme"] });
	return () => {
		system.removeEventListener("change", changed);
		chosen.disconnect();
	};
}

/** Whether Pi Roam shows dark. */
function useDark(): boolean {
	return useSyncExternalStore(onDarkChange, isDarkNow);
}

/** File name `name` without the extensions of a diagram's, and whether it is an SVG's. */
function nameOf(name: string): { readonly stem: string; readonly svg: boolean } {
	return { stem: name.replace(/(?:\.(?:drawio|dio))?(?:\.svg)?$/i, "") || name, svg: /\.svg$/i.test(name) };
}

function samePages(a: readonly DiagramPage[], b: readonly DiagramPage[]): boolean {
	return a.length === b.length && a.every(({ id, name }, at) => id === b[at]!.id && name === b[at]!.name);
}

/** What went wrong, in the reader's words. */
function problemOf(state: SyncState, editable: boolean, t: ReturnType<typeof useTexts>["t"]): string | undefined {
	if (state.kind === "gone") return t("gone");
	if (state.kind === "broken") return t("broken", state.why);
	if (state.kind === "failed") return t(editable ? "failed" : "viewFailed", state.why);
	return undefined;
}

/** SVG `file` that holds no diagram, as an image: its scripts never run. `read` is another at each new text of it. */
function PlainPicture({ file, onStatus, read }: FileViewerProps & { readonly read: SyncState }) {
	const { t } = useTexts();
	const { overlap } = useAction();
	const [src, setSrc] = useState<string>();
	const show = useEffectEvent(async (shown: ViewedFile, gone: () => boolean) => {
		const answer = await overlap(async (ctx) => {
			const response = await fetch(await shown.url("once", ctx));
			return response.ok ? await response.blob() : undefined;
		});
		if (gone()) return;
		if (answer.kind === "failed") return onStatus({ kind: "failed", text: answer.error });
		if (answer.value === undefined) return onStatus({ kind: "failed", text: t("noImage") });
		setSrc(URL.createObjectURL(new Blob([answer.value], { type: "image/svg+xml" })));
	});
	useEffect(() => {
		if (read.kind !== "plain") return;
		let gone = false;
		void show(file, () => gone);
		return () => {
			gone = true;
		};
	}, [file, read]);
	useEffect(() => (src === undefined ? undefined : () => URL.revokeObjectURL(src)), [src]);
	if (src === undefined) return null;
	return (
		<img
			alt={file.name}
			className={styles.picture}
			data-drawio-picture=""
			onError={() => onStatus({ kind: "failed", text: t("noImage") })}
			onLoad={() => onStatus({ kind: "shown" })}
			src={src}
		/>
	);
}
