// The diagram viewer: a `.drawio`, `.dio` or `.drawio.svg` file in the draw.io editor, in the File pane. The editor runs
// in a sandboxed frame with an origin of its own; it gets the diagram and gives it back as messages (`editor-frame.ts`), and the
// file is read and written as the person themselves (`file-port.ts`), kept in step both ways (`sync.ts`). With Read
// alone it is draw.io's viewer. An SVG that holds no diagram shows as the picture it is.

import { Button, Tabs, Text } from "@earendil-works/elanor-react";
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
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { FRAME_SANDBOX, frameAddress } from "./editor-address.ts";
import { openEditor, type PagePort } from "./editor-frame.ts";

import { type FilePlace, filePort, placeOf } from "./file-port.ts";
import { messages } from "./messages.ts";
import { type DiagramPage, DiagramSync, type EditorPort, LOOK_EVERY, type SyncState } from "./sync.ts";
import styles from "./viewer.module.css";

/** How long the editor has to come up before its absence is said, in milliseconds. */
const UP_WITHIN = 20_000;

/** How often the file is looked at after a look that failed, in milliseconds. */
const RETRY_EVERY = 10_000;

const ACCESS = ["access"] as const;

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
	const [pages, setPages] = useState<readonly DiagramPage[]>([]);
	const [chosen, setChosen] = useState<string>();
	const sync = useRef<DiagramSync>(undefined);
	const editor = useRef<EditorPort & PagePort>(undefined);
	// The frame's address is chosen once: another width or language would load the editor anew.
	const narrow = useNarrowViewport();
	const [src] = useState(() => frameAddress({ editable, narrow, locale }));
	const { path } = file;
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
	const heard = useEffectEvent((now: SyncState) => {
		setState(now);
		const next = sync.current?.pages ?? [];
		if (now.kind === "saved" && !samePages(pages, next)) setPages(next);
	});
	// Before the frame can say it is up: both are there from the commit that shows it.
	useLayoutEffect(() => {
		const made = new DiagramSync({ file: port(), editable, onState: heard });
		sync.current = made;
		// The file is read while the editor still loads: a broken one, or a plain picture, says so at once.
		void made.look();
		return () => void made.close();
	}, [editable]);
	useLayoutEffect(() => {
		if (plain) return;
		const timer = setTimeout(() => setLate(true), UP_WITHIN);
		const close = openEditor({
			frame: frame.current!,
			editable,
			onReady: (up) => {
				clearTimeout(timer);
				setLate(false);
				editor.current = up;
				sync.current?.attach(up);
			},
			onEdit: (xml) => sync.current?.edited(xml),
			noAnswer: () => text("noAnswer"),
		});
		return () => {
			clearTimeout(timer);
			close();
		};
	}, [plain, editable]);
	// Looked at on a clock while the page shows, and at once when the File pane reads the file anew.
	const failed = state.kind === "failed";
	useEffect(() => {
		const timer = setInterval(
			() => {
				if (document.visibilityState === "visible") void sync.current?.look();
			},
			failed ? RETRY_EVERY : LOOK_EVERY,
		);
		return () => clearInterval(timer);
	}, [failed]);
	useEffect(() => {
		if (file.path === path) void sync.current?.look();
	}, [file, path]);
	useEffect(() => {
		if (!plain) onStatus({ kind: "shown" });
	}, [plain, onStatus]);
	const turn = (page: string) => {
		setChosen(page);
		editor.current?.turnTo(page);
		if (editor.current !== undefined) sync.current?.attach(editor.current);
	};
	const retry = useCallback(() => void sync.current?.look(), []);
	if (plain) return <PlainPicture file={file} onStatus={onStatus} />;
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
				{/* The editor has its own; the viewer's hide in a bar this pane is too small for. */}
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
				{failed ? (
					<Button data-drawio-retry="" density="compact" hierarchy="secondary" onClick={retry}>
						{t("retry")}
					</Button>
				) : null}
			</div>
			<iframe
				allow="clipboard-read; clipboard-write; fullscreen"
				className={styles.frame}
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

/** SVG `file` that holds no diagram, as an image: its scripts never run. */
function PlainPicture({ file, onStatus }: FileViewerProps) {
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
		let gone = false;
		void show(file, () => gone);
		return () => {
			gone = true;
		};
	}, [file]);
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
