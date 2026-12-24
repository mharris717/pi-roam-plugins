// The gallery: a folder's images as tiles, its subfolders above them, of the conversation's folder or of the session's
// uploads (where attached and generated images land). A press picks an image, a second one another; what can be done
// with the picked shows below. It reads the folder as it opens, on Refresh and at each end of the agent's turn.
import { Button, SegmentedControl, Text } from "@earendil-works/elanor-react";
import { lastName, parentPath, type SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { FolderListing } from "@earendil-works/pi-roam/v1/files";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	ArrowUpwardIcon,
	ErrorLine,
	FolderIcon,
	ImageIcon,
	RefreshIcon,
	useAction,
	useHeld,
	useMessages,
	useMessageText,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { isImageName } from "./contract.ts";
import styles from "./images.module.css";
import { messages } from "./messages.ts";
import { ToolButton } from "./parts.tsx";
import { type FilesAccess, type ImageFile, PREVIEW_MAX, usePicture } from "./picture-load.ts";

const READ = ["entries", "status"] as const;
const CONVERSATIONS = ["conversations"] as const;

type GalleryProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly machine: MachineId;
	readonly files: FilesAccess;
	/** The conversation's folder, where the gallery starts. */
	readonly folder: string;
	/** Whether another view shows over it. */
	readonly hidden: boolean;
	readonly onCompare: (first: ImageFile, second: ImageFile) => void;
	readonly onMask: (file: ImageFile) => void;
};

type Source = "working" | "uploads";

export function Gallery(props: GalleryProps) {
	const { session, conversation, machine, files, folder, hidden, onCompare, onMask } = props;
	const { t } = useMessages(messages);
	const action = useAction();
	const [source, setSource] = useState<Source>("working");
	const [uploads, setUploads] = useState<string>();
	const [at, setAt] = useState(folder);
	const [picked, setPicked] = useState<readonly ImageFile[]>([]);
	const go = (to: string) => {
		setAt(to);
		setPicked([]);
	};
	const show = async (next: Source) => {
		if (next === "working") {
			setSource(next);
			return go(folder);
		}
		// The session's uploads folder is named only by where an attached file would land: asked for once, nothing sent.
		const found =
			uploads ??
			(await action.run(async (ctx) => parentPath((await files.attach({ name: "image.png" }, ctx)).path)));
		const path = typeof found === "string" ? found : found.kind === "done" ? found.value : undefined;
		if (path === undefined) return;
		setUploads(path);
		setSource(next);
		go(path);
	};
	const pick = (file: ImageFile) =>
		setPicked((now) =>
			now.some((one) => one.path === file.path)
				? now.filter((one) => one.path !== file.path)
				: // A third takes the older one's place.
					[...now.slice(-1), file],
		);
	const [first, second] = picked;
	return (
		<div className={styles.gallery} hidden={hidden}>
			<div className={styles.head}>
				<SegmentedControl.Root<Source>
					aria-label={t("source")}
					density="compact"
					onValueChange={([next]) => {
						if (next !== undefined) void show(next);
					}}
					value={[source]}
				>
					<SegmentedControl.Item data-images-source="working" value="working">
						{t("folderWorking")}
					</SegmentedControl.Item>
					<SegmentedControl.Item data-images-source="uploads" value="uploads">
						{t("folderUploads")}
					</SegmentedControl.Item>
				</SegmentedControl.Root>
			</div>
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
			<FolderImages
				conversation={conversation}
				files={files}
				folder={at}
				key={at}
				machine={machine}
				onFolder={go}
				onPick={pick}
				picked={picked}
				session={session}
				top={source === "uploads" ? uploads : undefined}
			/>
			<div className={styles.actions} data-images-actions="">
				<Text className={styles.hint} role="status">
					{first === undefined ? t("hint") : t("picked", picked.length)}
				</Text>
				{first === undefined ? null : (
					<div className={styles.buttons}>
						<Button density="compact" hierarchy="tertiary" onClick={() => setPicked([])}>
							{t("unpick")}
						</Button>
						{second === undefined ? (
							<Button data-images-mask="" hierarchy="primary" onClick={() => onMask(first)}>
								{t("mask")}
							</Button>
						) : (
							<Button data-images-compare="" hierarchy="primary" onClick={() => onCompare(first, second)}>
								{t("compare")}
							</Button>
						)}
					</div>
				)}
			</div>
		</div>
	);
}

/** One folder: its path with the way up (none above `top`), its subfolders and its images. */
function FolderImages({
	session,
	conversation,
	machine,
	files,
	folder,
	top,
	picked,
	onFolder,
	onPick,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly machine: MachineId;
	readonly files: FilesAccess;
	readonly folder: string;
	readonly top: string | undefined;
	readonly picked: readonly ImageFile[];
	readonly onFolder: (folder: string) => void;
	readonly onPick: (file: ImageFile) => void;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const screen = `rcarmo.images:${useId()}`;
	const listing = useHeld(
		FolderListing,
		{ workspace: session, machine, path: folder, folders: false, hidden: false, screen },
		READ,
	);
	const action = useAction(listing.kind === "ready" ? listing.held : undefined);
	const refresh = () => {
		if (listing.kind === "ready") void action.run((ctx) => listing.held.plain.refresh({}, ctx));
	};
	useTurnEnd(session, conversation, refresh);
	const parent = folder === top ? undefined : parentPath(folder);
	return (
		<>
			<div className={styles.folderLine}>
				<ToolButton
					disabled={parent === undefined}
					label={parent === undefined ? t("up", "") : t("up", lastName(parent) || parent)}
					name="up"
					onClick={() => parent !== undefined && onFolder(parent)}
				>
					<ArrowUpwardIcon />
				</ToolButton>
				{/* Cut at its start, where the name of the folder itself doesn't stand. */}
				<span className={styles.path} title={folder}>
					<bdi>{folder}</bdi>
				</span>
				<ToolButton label={t("refresh")} name="refresh" onClick={refresh}>
					<RefreshIcon />
				</ToolButton>
			</div>
			<div className={styles.scroller}>{body()}</div>
		</>
	);

	function body() {
		if (listing.kind === "loading") return <Text className={styles.note}>{t("loading")}</Text>;
		if (listing.kind === "unavailable") return <ErrorLine text={listing.why ?? t("noPreview")} />;
		if (listing.kind === "failed") return <ErrorLine text={listing.error} />;
		const { entries, status } = listing.held.data;
		if (status.kind === "failed") {
			return (
				<div className={styles.failure}>
					<ErrorLine text={status.message === undefined ? status.details : text(status.message)} />
					<Button density="compact" hierarchy="secondary" onClick={refresh}>
						{t("retry")}
					</Button>
				</div>
			);
		}
		if (status.kind === "reading" && entries.rows.length === 0) {
			return <Text className={styles.note}>{t("loading")}</Text>;
		}
		const folders = entries.rows.filter((entry) => entry.kind === "directory");
		const images = entries.rows.filter((entry) => entry.kind !== "directory" && isImageName(entry.name));
		return (
			<>
				{folders.length === 0 ? null : (
					<ul className={styles.folders}>
						{folders.map((entry) => (
							<li key={entry.path}>
								<Button
									className={styles.folder}
									data-images-folder={entry.name}
									density="compact"
									hierarchy="secondary"
									iconStart={<FolderIcon />}
									onClick={() => onFolder(entry.path)}
								>
									<span className={styles.folderName}>{entry.name}</span>
								</Button>
							</li>
						))}
					</ul>
				)}
				{images.length === 0 && !entries.moreAfter ? (
					<div className={styles.empty} data-images-empty="">
						<ImageIcon />
						<Text>{t("empty")}</Text>
						<Text className={styles.hint}>{t("emptyHint")}</Text>
					</div>
				) : (
					<ul className={styles.tiles}>
						{images.map((file) => (
							<li key={file.path}>
								<Tile
									file={file}
									files={files}
									onPick={() => onPick(file)}
									order={picked.findIndex((one) => one.path === file.path)}
								/>
							</li>
						))}
					</ul>
				)}
				{entries.moreAfter ? (
					<Button
						density="compact"
						hierarchy="secondary"
						onClick={() => void action.run((ctx) => listing.held.plain.more({}, ctx))}
						pending={action.pending}
					>
						{t("more")}
					</Button>
				) : null}
			</>
		);
	}
}

/** An image's tile, picked as the `order`th (-1: not); its thumbnail loads once it comes near the view. */
function Tile({
	file,
	files,
	order,
	onPick,
}: {
	readonly file: ImageFile;
	readonly files: FilesAccess;
	readonly order: number;
	readonly onPick: () => void;
}) {
	const { t } = useMessages(messages);
	const tile = useRef<HTMLButtonElement>(null);
	const [near, setNear] = useState(false);
	useEffect(() => {
		const watched = new IntersectionObserver(
			(seen) => {
				if (!seen.some((one) => one.isIntersecting)) return;
				setNear(true);
				watched.disconnect();
			},
			{ rootMargin: "200px" },
		);
		watched.observe(tile.current!);
		return () => watched.disconnect();
	}, []);
	const large = file.size > PREVIEW_MAX;
	const picture = usePicture(files, near && !large ? file : undefined, "thumbnail");
	return (
		<button
			aria-pressed={order >= 0}
			className={styles.tile}
			data-images-tile={file.name}
			onClick={onPick}
			ref={tile}
			title={file.name}
			type="button"
		>
			<span className={styles.thumb}>
				{picture.kind === "ready" ? (
					<img alt="" src={picture.url} />
				) : (
					<span className={styles.thumbNote}>
						{large ? t("tooLarge") : picture.kind === "failed" ? t("noPreview") : <ImageIcon />}
					</span>
				)}
				{order < 0 ? null : (
					<span aria-hidden="true" className={styles.badge}>
						{order + 1}
					</span>
				)}
			</span>
			<span className={styles.tileName}>{file.name}</span>
		</button>
	);
}

/** Runs `then` at each end of `conversation`'s turn: the agent may have written images. */
function useTurnEnd(session: SessionId, conversation: ConversationKey, then: () => void): void {
	const agent = useSessionAgent(session, CONVERSATIONS);
	const rows = agent.kind === "ready" ? agent.held.data.conversations.rows : undefined;
	const busy = rows?.find((row) => row.conversation === conversation)?.run.kind === "busy";
	const was = useRef(busy);
	const ended = useEffectEvent(then);
	useEffect(() => {
		if (was.current && !busy) ended();
		was.current = busy;
	}, [busy]);
}
