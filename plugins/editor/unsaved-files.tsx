// The files whose unsaved text shows nowhere (their tab closed, or another file shown in it), as chips under the message
// field: each opens its file again, or the session it was edited in. The page asks before it closes on them (`buffer.ts`),
// and this says which they are.

import { Chip } from "@earendil-works/elanor-react";
import { lastName, type SessionId } from "@earendil-works/pi-roam/v1";
import { EditIcon, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { FilePane } from "@earendil-works/pi-roam/v1/web/files";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useSyncExternalStore } from "react";
import { type FileSpot, onUnsavedFiles, unsavedFiles } from "./buffer.ts";
import { messages } from "./messages.ts";

/** The chips under session `session`'s message field; nothing while no file needs one. */
export function UnsavedFiles({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const files = useSyncExternalStore(onUnsavedFiles, unsavedFiles);
	const side = useSessionSide();
	const links = useLinks();
	const open = ({ workspace, machine, path }: FileSpot) => {
		if (workspace === session) side?.open(FilePane, { machine, path });
		else links.open({ kind: "workspace", workspace });
	};
	return files.map((file) => {
		const { workspace, machine, path } = file;
		return (
			<Chip.Root
				data-editor-unsaved-file={path}
				density="compact"
				key={`${workspace} ${machine} ${path}`}
				render={<button onClick={() => open(file)} type="button" />}
				semantic="warning"
				title={t(workspace === session ? "openUnsavedTip" : "openUnsavedElsewhereTip", path)}
				variant="soft"
			>
				<Chip.Icon>
					<EditIcon />
				</Chip.Icon>
				<Chip.Label>{t("openUnsaved", lastName(path))}</Chip.Label>
			</Chip.Root>
		);
	});
}
