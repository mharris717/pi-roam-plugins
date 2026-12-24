// The Edit view of the File pane (a `FileViewer`): a text file in the editor, saved over the version it was opened at
// (`buffer.ts`, `own.ts`), read only for a person without Use on its machine.

import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import type { MessagesOf, Translator } from "@earendil-works/pi-roam/v1";
import { FileShown } from "@earendil-works/pi-roam/v1/files";
import {
	ChatBubbleIcon,
	ErrorLine,
	type Held,
	SettingsIcon,
	useAction,
	useHeld,
	useMessages,
	useMessageText,
	ViewAgendaIcon,
} from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import type { FileViewer, FileViewerProps } from "@earendil-works/pi-roam/v1/web/files";
import { openModalRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import {
	type KeyboardEvent,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { type BufferState, EditBuffer, type EditorOptions, type FileSpot, hasDraft, TAKE_KEY_SHOWN } from "./buffer.ts";
import { composerOf, onComposers, reference } from "./composers.ts";
import {
	FontSizePreference,
	TabSizePreference,
	VimPreference,
	WhitespacePreference,
	WrapPreference,
} from "./contract.ts";
import styles from "./editor.module.css";
import { EDITED_EXTENSIONS } from "./languages.ts";
import { messages } from "./messages.ts";
import { EditedFile, type OnDisk } from "./own.ts";
import { type FilePlace, placeOfDownload } from "./place.ts";
import { editorPlugin } from "./plugin.ts";
import { sendSave } from "./send.ts";

/** What the view reads of the file: what the person may do, and what is on disk. */
const READ = ["access", "disk"] as const;

type File = Held<typeof EditedFile, typeof READ>;

/** The Edit view, a choice of the File pane for every extension the editor knows; Source stays one after it. */
export const EDIT_VIEWER: FileViewer = {
	viewer: editorPlugin.id("edit"),
	title: messages.message("viewerTitle"),
	extensions: EDITED_EXTENSIONS,
	holds: "text",
	component: EditViewer,
};

function EditViewer({ file, onStatus, line }: FileViewerProps) {
	const { t } = useMessages(messages);
	const place = useFilePlace(file, onStatus, t("unknownPlace"));
	const hold = useHeld(EditedFile, place === undefined ? undefined : { ...place, path: file.path }, READ);
	const spot = useMemo(() => (place === undefined ? undefined : { ...place, path: file.path }), [place, file.path]);
	const why =
		hold.kind === "unavailable" ? (hold.why ?? t("noAccess")) : hold.kind === "failed" ? hold.error : undefined;
	useEffect(() => {
		if (why !== undefined) onStatus({ kind: "failed", text: why });
	}, [why, onStatus]);
	if (spot === undefined || hold.kind !== "ready") return null;
	return <EditorPane file={hold.held} line={line} name={file.name} onStatus={onStatus} spot={spot} />;
}

/** Where `file` is, asked once per file (`placeOfDownload`); failed through `onStatus` where that can't be told. */
function useFilePlace(
	file: FileViewerProps["file"],
	onStatus: FileViewerProps["onStatus"],
	unknown: string,
): FilePlace | undefined {
	const action = useAction();
	const [found, setFound] = useState<FilePlace>();
	const ask = useEffectEvent(async (gone: () => boolean) => {
		const answer = await action.overlap(async (ctx) => placeOfDownload(await file.url("once", ctx)));
		if (gone()) return;
		if (answer.kind === "failed") onStatus({ kind: "failed", text: answer.error });
		else if (answer.value === undefined) onStatus({ kind: "failed", text: unknown });
		else setFound(answer.value);
	});
	// Once per mount: the pane mounts a viewer anew for another file.
	useEffect(() => {
		let left = false;
		void ask(() => left);
		return () => {
			left = true;
		};
	}, []);
	return found;
}

function EditorPane({
	file,
	line,
	name,
	onStatus,
	spot,
}: {
	readonly file: File;
	readonly line: number | undefined;
	readonly name: string;
	readonly onStatus: FileViewerProps["onStatus"];
	readonly spot: FileSpot;
}) {
	const { t } = useMessages(messages);
	const messageText = useMessageText();
	const { access, disk } = file.data;
	const writable = access === "use";
	const options = useEditorOptions();
	const saving = useAction(file);
	const parent = useRef<HTMLDivElement>(null);
	const [buffer, setBuffer] = useState<EditBuffer>();
	const state = useBufferState(buffer);

	// Opened once there is text to show: a file that can't be opened says why in its place, unless unsaved text is kept.
	const opens = disk.kind === "text" || hasDraft(spot);
	const shows = opens || buffer !== undefined;
	const failure = shows ? undefined : failureText(disk, t, messageText);
	useEffect(() => {
		onStatus(failure === undefined ? { kind: "shown" } : { kind: "failed", text: failure });
	}, [failure, onStatus]);

	const save = useEffectEvent((overwrite: boolean) => {
		if (buffer === undefined || !writable) return;
		if (!overwrite && !buffer.state.dirty) return;
		void saving.run(async (ctx) => {
			const sent = buffer.toSave(overwrite);
			buffer.saved(sent, await sendSave(file.plain, sent, ctx));
		});
	});

	const open = useEffectEvent((element: HTMLElement): EditBuffer => {
		// In a shadow root, as Pi Roam's own editor is: the page's CSP refuses the style elements CodeMirror adds.
		const root = element.shadowRoot ?? element.attachShadow({ mode: "open" });
		const holder = element.ownerDocument.createElement("div");
		// Over the pane's box (`.text`), whose height comes from flex: a percentage of it would be none.
		holder.style.position = "absolute";
		holder.style.inset = "0";
		root.append(holder);
		return new EditBuffer({
			file: spot,
			name,
			parent: holder,
			root,
			disk,
			label: t("editorLabel", name),
			writable,
			options,
			line,
			takeTheirs: { label: t("takeTheirs"), title: t("takeTheirsKey", TAKE_KEY_SHOWN) },
			onSave: () => save(false),
		});
	});
	const opening = useLatched(opens);
	useLayoutEffect(() => {
		if (!opening || parent.current === null) return;
		const opened = open(parent.current);
		setBuffer(opened);
		return () => {
			const holder = opened.view.dom.parentElement;
			opened.close();
			holder?.remove();
			setBuffer(undefined);
		};
		// `opening` turns true once and the view stays: a file deleted while open is a conflict, not a closed editor.
	}, [opening]);

	useLayoutEffect(() => buffer?.disk(disk), [buffer, disk]);
	useLayoutEffect(() => buffer?.setWritable(writable), [buffer, writable]);
	useLayoutEffect(() => buffer?.setOptions(options), [buffer, options]);
	const label = t("editorLabel", name);
	useLayoutEffect(() => buffer?.setLabel(label), [buffer, label]);
	useRefreshShown(spot, disk);

	const { dirty, comparing } = state;
	const insert = useSyncExternalStore(onComposers, () => composerOf(spot.workspace));
	const addLabel = t(state.selected ? "addToMessage" : "addFileToMessage");
	const compareLabel = t(comparing ? "compareStop" : "compare");
	// While a save is out, its own text landing on disk is no conflict: its answer says what is one.
	const conflict = saving.pending ? undefined : state.conflict;
	// A file that can't be read now says nothing against a save: the server compares the versions once it can.
	const unread = conflict?.kind === "failed";
	const status = saving.pending
		? "saving"
		: !writable
			? "readOnly"
			: dirty || (conflict !== undefined && !unread)
				? "unsaved"
				: unread
					? "unread"
					: "saved";
	const onKeyDown = (event: KeyboardEvent) => {
		// Save from the toolbar too; in the text the editor's own key took it.
		if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key === "s") {
			event.preventDefault();
			if (!event.nativeEvent.composedPath().includes(buffer?.view.dom as EventTarget)) save(false);
		}
	};
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a key of the whole view, for the controls inside it.
		<div className={styles.pane} data-editor-pane={status} onKeyDown={onKeyDown}>
			<div className={styles.bar}>
				<Text
					className={styles.status}
					data-editor-status={status}
					role="status"
					title={writable ? undefined : t("readOnlyNote")}
				>
					{t(STATUS[status])}
				</Text>
				{insert === undefined || buffer === undefined ? null : (
					<IconButton
						aria-label={addLabel}
						data-editor-add-to-message=""
						density="compact"
						hierarchy="tertiary"
						onClick={() => insert(reference(spot.path, buffer.excerpt()))}
						title={addLabel}
					>
						<ChatBubbleIcon />
					</IconButton>
				)}
				{writable ? (
					<>
						<IconButton
							aria-label={compareLabel}
							aria-pressed={comparing}
							data-editor-compare=""
							density="compact"
							disabled={!dirty && (conflict === undefined || unread)}
							hierarchy="tertiary"
							onClick={() => buffer?.compare(!comparing)}
							title={compareLabel}
						>
							<ViewAgendaIcon />
						</IconButton>
						<Button
							data-editor-revert=""
							density="compact"
							disabled={!dirty || saving.pending}
							hierarchy="tertiary"
							onClick={() => buffer?.revert()}
						>
							{t("revert")}
						</Button>
						<Button
							data-editor-save=""
							density="compact"
							disabled={!dirty || (conflict !== undefined && !unread)}
							hierarchy="primary"
							onClick={() => save(false)}
							pending={saving.pending}
						>
							{t("save")}
						</Button>
					</>
				) : null}
				<IconButton
					aria-label={t("openSettings")}
					data-editor-settings-button=""
					density="compact"
					hierarchy="tertiary"
					onClick={() => openModalRoute(MeModalRoute, ["editor"])}
				>
					<SettingsIcon />
				</IconButton>
			</div>
			{conflict === undefined ? null : (
				<div className={styles.conflict} data-editor-conflict={conflict.kind} role="alert">
					<Text>{conflictText(conflict, t, messageText)}</Text>
					<div className={styles.choices}>
						{conflict.kind === "text" ? (
							<Button
								data-editor-load=""
								density="compact"
								disabled={saving.pending}
								hierarchy="secondary"
								onClick={() => buffer?.loadDisk()}
							>
								{t("loadDisk")}
							</Button>
						) : null}
						{writable && (conflict.kind === "text" || conflict.kind === "missing") ? (
							<Button
								data-editor-overwrite=""
								density="compact"
								disabled={saving.pending}
								hierarchy="secondary"
								onClick={() => save(true)}
							>
								{t(conflict.kind === "missing" ? "recreate" : "overwrite")}
							</Button>
						) : null}
					</div>
				</div>
			)}
			<ErrorLine text={saving.error} />
			<div className={styles.text} data-editor-text="" ref={parent} />
		</div>
	);
}

/** The status line's message of each status. */
const STATUS = {
	saving: "statusSaving",
	readOnly: "statusReadOnly",
	unsaved: "statusUnsaved",
	saved: "statusSaved",
	unread: "statusUnread",
} as const;

type Translate = Translator<(typeof messages)["namespace"], MessagesOf<typeof messages>>;

/** Why file `disk` can't be opened. */
function failureText(disk: OnDisk, t: Translate, messageText: ReturnType<typeof useMessageText>): string | undefined {
	switch (disk.kind) {
		case "text":
			return undefined;
		case "missing":
			return t("missing");
		case "unsupported":
			return t(disk.why);
		case "failed":
			return disk.message === undefined ? disk.details : messageText(disk.message);
	}
}

/** What the person reads when `disk` is there instead of the version they edited. */
function conflictText(disk: OnDisk, t: Translate, messageText: ReturnType<typeof useMessageText>): string {
	switch (disk.kind) {
		case "text":
			return t("conflictChanged");
		case "missing":
			return t("conflictMissing");
		case "unsupported":
			return t("conflictUnsupported");
		case "failed":
			return t("conflictFailed", disk.message === undefined ? disk.details : messageText(disk.message));
	}
}

/** The person's editor preferences, one object while they are the same. */
function useEditorOptions(): EditorOptions {
	const [vim] = usePreference(VimPreference);
	const [fontSize] = usePreference(FontSizePreference);
	const [whitespace] = usePreference(WhitespacePreference);
	const [wrap] = usePreference(WrapPreference);
	const [tabSize] = usePreference(TabSizePreference);
	return useMemo(() => ({ vim, fontSize, whitespace, wrap, tabSize }), [vim, fontSize, whitespace, wrap, tabSize]);
}

const CLOSED: BufferState = { dirty: false, conflict: undefined, comparing: false, selected: false };
const NEVER = () => () => {};

function useBufferState(buffer: EditBuffer | undefined): BufferState {
	return useSyncExternalStore(
		useMemo(() => (buffer === undefined ? NEVER : (changed: () => void) => buffer.subscribe(changed)), [buffer]),
		() => buffer?.state ?? CLOSED,
	);
}

/** `value`, true for good once it was. */
function useLatched(value: boolean): boolean {
	const [latched, setLatched] = useState(value);
	if (value && !latched) setLatched(true);
	return latched || value;
}

/**
 * Has the File pane read the file's facts again after each change on disk (its size at the foot, the text of its Source
 * view), which it follows only for uploads.
 */
function useRefreshShown(spot: FileSpot, disk: OnDisk): void {
	const hold = useHeld(FileShown, spot, NOTHING);
	const action = useAction();
	const version = disk.kind === "text" ? disk.version : disk.kind;
	const seen = useRef(version);
	const refresh = useEffectEvent(() => {
		if (hold.kind === "ready") void action.overlap((ctx) => hold.held.plain.refresh({}, ctx));
	});
	useEffect(() => {
		if (seen.current === version) return;
		seen.current = version;
		// A file gone keeps the pane's last facts: read again, the pane would close the view and what is unsaved in it.
		if (disk.kind === "text") refresh();
	}, [version, disk.kind]);
}

const NOTHING = [] as const;
