// The mask editor: a brush over the picture marks the part to change, the person says what should be there, and "Send to
// Pi" uploads the mask beside the message's files and asks the conversation's agent to inpaint. The mask is what was
// done to it (`strokes.ts`), drawn on a canvas of the picture's own shape; the picture itself is never changed here.
import { Button, Field, SegmentedControl, Text, TextArea } from "@earendil-works/elanor-react";
import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	DeleteIcon,
	DrawIcon,
	ErrorLine,
	InkEraserIcon,
	RedoIcon,
	UndoIcon,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	type CSSProperties,
	type KeyboardEvent,
	type PointerEvent,
	type RefObject,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import styles from "./images.module.css";
import { type Fraction, moved, within } from "./loupe.ts";
import { messages } from "./messages.ts";
import { BoxIcon, ToolButton, ViewHead } from "./parts.tsx";
import { type FilesAccess, type ImageFile, type Loaded, usePicture } from "./picture-load.ts";
import { inpaintRequest, stemOf } from "./request.ts";
import {
	boxBetween,
	did,
	drawMask,
	drawStroke,
	type MaskAct,
	type MaskHistory,
	maskSize,
	mayMark,
	NO_MASK,
	type Point,
	redone,
	undone,
} from "./strokes.ts";

const NO_READ = [] as const;

type EditorProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly machine: MachineId;
	readonly files: FilesAccess;
	readonly file: ImageFile;
	readonly onBack: () => void;
};

export function MaskEditor(props: EditorProps) {
	const { files, file, onBack } = props;
	const { t } = useMessages(messages);
	const picture = usePicture(files, file, "whole");
	return (
		<div className={styles.view} data-images-view="mask">
			<ViewHead onBack={onBack}>
				<span className={styles.headName} title={file.name}>
					{file.name}
				</span>
			</ViewHead>
			{picture.kind === "loading" ? (
				<Text className={styles.note}>{t("loading")}</Text>
			) : picture.kind === "failed" ? (
				<ErrorLine text={t("imageFailed", file.name)} />
			) : (
				<Editor {...props} picture={picture} />
			)}
		</div>
	);
}

function Editor({ session, conversation, machine, files, file, picture }: EditorProps & { readonly picture: Loaded }) {
	const { t } = useMessages(messages);
	const canvas = useRef<HTMLCanvasElement>(null);
	const [history, setHistory] = useState(NO_MASK);
	const [tool, setTool] = useState<Tool>("paint");
	const [size, setSize] = useState(8);
	const [prompt, setPrompt] = useState("");
	const sizeId = useId();
	const act = (one: MaskAct) => setHistory((now) => did(now, one));
	const marked = mayMark(history.done);
	return (
		<div className={styles.viewBody}>
			<MaskStage
				brush={{ tool, size }}
				canvas={canvas}
				history={history}
				name={file.name}
				onAct={act}
				onBrush={(next) => {
					setTool(next.tool);
					setSize(next.size);
				}}
				onRedo={() => setHistory(redone)}
				onUndo={() => setHistory(undone)}
				picture={picture}
			/>
			<div className={styles.controls}>
				<SegmentedControl.Root<Tool>
					aria-label={t("tool")}
					density="compact"
					onValueChange={([next]) => {
						if (next !== undefined) setTool(next);
					}}
					value={[tool]}
				>
					<SegmentedControl.Item
						aria-label={t("paint")}
						data-images-brush="paint"
						title={t("paint")}
						value="paint"
					>
						<DrawIcon />
					</SegmentedControl.Item>
					<SegmentedControl.Item aria-label={t("box")} data-images-brush="box" title={t("box")} value="box">
						<BoxIcon />
					</SegmentedControl.Item>
					<SegmentedControl.Item
						aria-label={t("erase")}
						data-images-brush="erase"
						title={t("erase")}
						value="erase"
					>
						<InkEraserIcon />
					</SegmentedControl.Item>
				</SegmentedControl.Root>
				<label className={styles.srOnly} htmlFor={sizeId}>
					{t("brushSize")}
				</label>
				<input
					className={styles.range}
					data-images-size=""
					disabled={tool === "box"}
					id={sizeId}
					max={MOST}
					min={LEAST}
					onChange={(event) => setSize(event.currentTarget.valueAsNumber)}
					title={t("brushSize")}
					type="range"
					value={size}
				/>
				<div className={styles.buttons}>
					<ToolButton
						disabled={history.done.length === 0}
						label={t("undo")}
						name="undo"
						onClick={() => setHistory(undone)}
					>
						<UndoIcon />
					</ToolButton>
					<ToolButton
						disabled={history.undone.length === 0}
						label={t("redo")}
						name="redo"
						onClick={() => setHistory(redone)}
					>
						<RedoIcon />
					</ToolButton>
					<ToolButton disabled={!marked} label={t("clear")} name="clear" onClick={() => act({ kind: "clear" })}>
						<DeleteIcon />
					</ToolButton>
					<Button
						data-images-invert=""
						density="compact"
						hierarchy="tertiary"
						onClick={() => act({ kind: "invert" })}
					>
						{t("invert")}
					</Button>
				</div>
			</div>
			<Field.Root>
				<Field.Label>{t("prompt")}</Field.Label>
				<TextArea
					data-images-prompt=""
					maxLength={20_000}
					onValueChange={setPrompt}
					placeholder={t("promptHint")}
					rows={2}
					value={prompt}
				/>
			</Field.Root>
			<SendLine
				canvas={canvas}
				conversation={conversation}
				file={file}
				files={files}
				machine={machine}
				marked={marked}
				prompt={prompt}
				session={session}
			/>
		</div>
	);
}

/** "Send to Pi": the mask uploaded, then the message; once sent, says so until the mask or the words change. */
function SendLine({
	session,
	conversation,
	machine,
	files,
	file,
	canvas,
	marked,
	prompt,
}: Omit<EditorProps, "onBack"> & {
	readonly canvas: RefObject<HTMLCanvasElement | null>;
	readonly marked: boolean;
	readonly prompt: string;
}) {
	const { t } = useMessages(messages);
	const feed = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const sender = feed.kind === "ready" ? feed.held.can.send : undefined;
	const action = useAction(sender);
	const [end, setEnd] = useState<{ readonly prompt: string; readonly text: string; readonly failed: boolean }>();
	const send = async () => {
		if (sender === undefined) return;
		setEnd(undefined);
		const result = await action.run(async (ctx) => {
			const mask = await maskFile(canvas.current!);
			if (mask === undefined) return "empty" as const;
			const { url, path } = await files.attach({ name: `${stemOf(file.name).slice(0, 80)}-mask.png` }, ctx);
			const answer = await fetch(url, { method: "PUT", body: mask, signal: ctx.abortSignal });
			if (!answer.ok) return answer.status;
			const parts = inpaintRequest({ machine, image: file.path, mask: path, prompt });
			await sender.submit({ parts, whenBusy: "followUp", requestId: uuidv7() }, ctx);
			return "sent" as const;
		});
		if (result.kind !== "done") return;
		const { value } = result;
		setEnd({
			prompt,
			failed: value !== "sent",
			text: value === "sent" ? t("sent") : value === "empty" ? t("sendNeeds") : t("uploadFailed", value),
		});
	};
	const needs = !marked || prompt.trim() === "";
	const error = action.error ?? (end?.failed ? end.text : undefined);
	const said = end !== undefined && !end.failed && end.prompt === prompt;
	return (
		<div className={styles.actions}>
			{error === undefined ? (
				<Text className={styles.hint} data-images-said="" role="status">
					{feed.kind === "ready" && sender === undefined
						? t("readOnly")
						: said
							? end.text
							: needs
								? t("sendNeeds")
								: ""}
				</Text>
			) : (
				<ErrorLine text={error} />
			)}
			<Button
				data-images-send=""
				disabled={needs || sender === undefined}
				hierarchy="primary"
				onClick={() => void send()}
				pending={action.pending}
			>
				{t("send")}
			</Button>
		</div>
	);
}

/** The painted mask as a PNG, white on black; `undefined` when nothing is painted. */
async function maskFile(painted: HTMLCanvasElement): Promise<Blob | undefined> {
	const { width, height } = painted;
	const { data } = painted.getContext("2d")!.getImageData(0, 0, width, height);
	let any = false;
	for (let at = 3; at < data.length && !any; at += 4) any = data[at]! > 0;
	if (!any) return undefined;
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const to = canvas.getContext("2d")!;
	to.drawImage(painted, 0, 0);
	to.globalCompositeOperation = "source-in";
	to.fillStyle = "#fff";
	to.fillRect(0, 0, width, height);
	to.globalCompositeOperation = "destination-over";
	to.fillStyle = "#000";
	to.fillRect(0, 0, width, height);
	return new Promise((resolve, reject) => {
		canvas.toBlob(
			(blob) => (blob === null ? reject(new Error("images: the mask could not be written")) : resolve(blob)),
			"image/png",
		);
	});
}

type Tool = "paint" | "box" | "erase";

/** What the pointer does, and the brush's width in hundredths of the picture's longest side. */
type Brush = { readonly tool: Tool; readonly size: number };
const LEAST = 1;
const MOST = 40;

/** The keys that pick a tool, as other mask editors have them. */
const TOOL_KEYS: ReadonlyMap<string, Tool> = new Map([
	["b", "paint"],
	["r", "box"],
	["e", "erase"],
]);

/**
 * The picture with the mask over it: a pointer paints or draws a box, and from the keyboard the arrows move the brush,
 * Space paints (or sets a box's corners), B, R and E pick the tool, [ and ] the size.
 */
function MaskStage({
	picture,
	name,
	history,
	brush,
	canvas,
	onAct,
	onBrush,
	onUndo,
	onRedo,
}: {
	readonly picture: Loaded;
	readonly name: string;
	readonly history: MaskHistory;
	readonly brush: Brush;
	readonly canvas: RefObject<HTMLCanvasElement | null>;
	readonly onAct: (act: MaskAct) => void;
	readonly onBrush: (brush: Brush) => void;
	readonly onUndo: () => void;
	readonly onRedo: () => void;
}) {
	const { t } = useMessages(messages);
	const { width, height } = maskSize(picture.width, picture.height);
	const [at, setAt] = useState<Fraction>();
	/** The stroke under way, drawn as it goes and kept once the pointer lifts. */
	const stroke = useRef<Point[]>(undefined);
	/** The box under way, from its first corner to where the pointer is. */
	const [corner, setCorner] = useState<Fraction>();
	const boxing = brush.tool === "box";
	const erase = brush.tool === "erase";
	const radius = Math.max(0.5, (Math.max(width, height) * brush.size) / 200);
	useEffect(() => {
		const to = canvas.current!.getContext("2d");
		if (to !== null) drawMask(to, history.done, { width, height }, colorOf(canvas.current!));
	}, [canvas, history, width, height]);
	const place = (event: { readonly clientX: number; readonly clientY: number }): Fraction => {
		const box = canvas.current!.getBoundingClientRect();
		return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
	};
	const pointOf = ({ x, y }: Fraction): Point => ({ x: x * width, y: y * height });
	const extend = (points: readonly Point[]) => {
		const so = stroke.current!;
		const from = so.at(-1);
		so.push(...points);
		const to = canvas.current!.getContext("2d");
		const fresh = from === undefined ? points : [from, ...points];
		if (to !== null) {
			drawStroke(to, { kind: "stroke", erase, radius, points: fresh }, colorOf(canvas.current!));
			to.globalCompositeOperation = "source-over";
		}
	};
	const down = (event: PointerEvent<HTMLCanvasElement>) => {
		if (event.button !== 0 || stroke.current !== undefined) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		if (boxing) return setCorner(place(event));
		stroke.current = [];
		extend([pointOf(place(event))]);
	};
	const move = (event: PointerEvent<HTMLCanvasElement>) => {
		setAt(place(event));
		if (stroke.current === undefined) return;
		// Every place the pointer passed since the last frame, so a fast stroke stays round.
		const passed = event.nativeEvent.getCoalescedEvents?.() ?? [];
		extend((passed.length === 0 ? [event] : passed).map((one) => pointOf(place(one))));
	};
	const box = (from: Fraction, to: Fraction) => {
		setCorner(undefined);
		// Dragged past the edge, a box ends there; a press alone marks nothing.
		const [first, last] = [from, to].map(({ x, y }) => pointOf({ x: within(x), y: within(y) })) as [Point, Point];
		const { width: wide, height: high } = boxBetween(first, last);
		if (wide >= 1 && high >= 1) onAct({ kind: "box", from: first, to: last });
	};
	const up = () => {
		if (corner !== undefined) return box(corner, at ?? corner);
		const points = stroke.current;
		stroke.current = undefined;
		if (points !== undefined) onAct({ kind: "stroke", erase, radius, points });
	};
	const key = (event: KeyboardEvent) => {
		const undo = event.key.toLowerCase() === "z" && (event.ctrlKey || event.metaKey);
		if (undo) {
			event.preventDefault();
			return event.shiftKey ? onRedo() : onUndo();
		}
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const tool = TOOL_KEYS.get(event.key.toLowerCase());
		if (tool !== undefined) {
			setCorner(undefined);
			return onBrush({ ...brush, tool });
		}
		if (event.key === "[" || event.key === "]") {
			const size = brush.size + (event.key === "]" ? 1 : -1);
			return onBrush({ ...brush, size: Math.min(MOST, Math.max(LEAST, size)) });
		}
		const now = at ?? { x: 0.5, y: 0.5 };
		const next = moved({ x: within(now.x), y: within(now.y) }, event.key, event.shiftKey ? 0.1 : 0.02);
		if (next !== undefined) {
			event.preventDefault();
			setAt(next);
		} else if (event.key === " ") {
			event.preventDefault();
			setAt(now);
			if (boxing) return corner === undefined ? setCorner(now) : box(corner, now);
			onAct({ kind: "stroke", erase, radius, points: [pointOf(now)] });
		}
	};
	return (
		<div className={styles.stageBox}>
			<div className={styles.stage} style={{ "--ratio": picture.width / picture.height } as CSSProperties}>
				<img alt="" className={styles.layer} draggable={false} src={picture.url} />
				<canvas
					aria-label={t("canvas", name)}
					className={styles.mask}
					data-images-canvas=""
					height={height}
					onKeyDown={key}
					onLostPointerCapture={up}
					onPointerDown={down}
					onPointerLeave={() => {
						if (stroke.current === undefined && corner === undefined) setAt(undefined);
					}}
					onPointerMove={move}
					ref={canvas}
					role="img"
					tabIndex={0}
					width={width}
				/>
				{at === undefined ? null : boxing ? (
					<span aria-hidden="true" className={styles.box} style={boxStyle(corner ?? at, at)} />
				) : (
					<span
						aria-hidden="true"
						className={styles.brush}
						style={{
							insetInlineStart: `${at.x * 100}%`,
							insetBlockStart: `${at.y * 100}%`,
							inlineSize: `${((radius * 2) / width) * 100}%`,
						}}
					/>
				)}
			</div>
		</div>
	);
}

/** Where the box between two places shows. */
function boxStyle(from: Fraction, to: Fraction): CSSProperties {
	const { x, y, width, height } = boxBetween(from, to);
	return { left: `${x * 100}%`, top: `${y * 100}%`, width: `${width * 100}%`, height: `${height * 100}%` };
}

/** The mask's colour, the canvas's own text colour: a context takes no custom property. */
function colorOf(canvas: HTMLCanvasElement): string {
	return getComputedStyle(canvas).color || "#d64d3b";
}
