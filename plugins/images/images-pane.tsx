// The Images pane, a side entry of a session view: the images on the machine a conversation works on. The gallery
// (`gallery.tsx`) shows a folder's; one picked opens the mask editor (`mask-editor.tsx`), two the comparison
// (`compare.tsx`). The gallery stays mounted behind them, so going back finds it as it was. Files are the reader's own
// `Files` of the machine: what they may not read there shows nowhere here.
import { Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, NotAvailable, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { ConversationPicker, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { Compare } from "./compare.tsx";
import { Gallery } from "./gallery.tsx";
import styles from "./images.module.css";
import { MaskEditor } from "./mask-editor.tsx";
import { messages } from "./messages.ts";
import type { ImageFile } from "./picture-load.ts";

const NO_READ = [] as const;

/** The pane for session `session`'s view: the conversation its route names, else the view's own. */
export function ImagesPane({ session, conversation: own, route }: SidePartProps<ConversationKey | undefined>) {
	const conversation = route.value ?? own;
	const { go } = route;
	return (
		<div className={styles.pane} data-images-pane="">
			<ConversationPicker onPick={go} session={session} value={conversation} />
			<ConversationImages conversation={conversation} session={session} />
		</div>
	);
}

/** The images where `conversation` works. */
function ConversationImages({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, conversation);
	switch (where.kind) {
		case "loading":
			return <Text className={styles.note}>{t("loading")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={where.error} />;
		case "ready": {
			if (where.chosen === null) return <Text className={styles.note}>{t("nowhere")}</Text>;
			const { machine, folder } = where.chosen;
			// Keyed by the conversation and the place: nothing picked in one shows in another.
			return (
				<MachineImages
					conversation={where.key}
					folder={folder}
					key={`${session}\n${where.key}\n${machine}\n${folder}`}
					machine={machine}
					session={session}
				/>
			);
		}
	}
}

/** What the pane shows over the gallery. */
type Open =
	| { readonly kind: "compare"; readonly files: readonly [ImageFile, ImageFile] }
	| { readonly kind: "mask"; readonly file: ImageFile };

function MachineImages({
	session,
	conversation,
	machine,
	folder,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly machine: MachineId;
	readonly folder: string;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(Files, { workspace: session, machine }, NO_READ);
	const [open, setOpen] = useState<Open>();
	switch (hold.kind) {
		case "loading":
			return <Text className={styles.note}>{t("loading")}</Text>;
		case "unavailable":
			return hold.why === undefined ? <NotAvailable /> : <ErrorLine text={hold.why} />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			break;
	}
	const files = hold.held.plain;
	const back = () => setOpen(undefined);
	return (
		<>
			<Gallery
				conversation={conversation}
				files={files}
				folder={folder}
				hidden={open !== undefined}
				machine={machine}
				onCompare={(first, second) => setOpen({ kind: "compare", files: [first, second] })}
				onMask={(file) => setOpen({ kind: "mask", file })}
				session={session}
			/>
			{open?.kind === "compare" ? <Compare files={files} onBack={back} pair={open.files} /> : null}
			{open?.kind === "mask" ? (
				<MaskEditor
					conversation={conversation}
					file={open.file}
					files={files}
					machine={machine}
					onBack={back}
					session={session}
				/>
			) : null}
		</>
	);
}
