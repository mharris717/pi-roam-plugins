// A scheduled prompt in its session's transcript: a link to the task that sent it (the transcript names it), and
// what it sent.

import { Link } from "@earendil-works/elanor-react";
import { useLinks, useMessages, useTargetNames } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import type { PromptData } from "./contract.ts";
import { SchedulerIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import styles from "./scheduler.module.css";

/** The entry (see the file's head). */
export function PromptEntry({ entry, session }: EntryRendererProps<PromptData>) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { task, prompt } = entry.data;
	// The task may live above the session, where the reader may not be let in, or be gone.
	const at = useTargetNames(useMemo(() => ({ things: [task], at: session }), [task, session])).things.get(
		task,
	)?.workspace;
	return (
		<div className={styles.entry} data-scheduler-entry={entry.data.run}>
			<div className={styles.entryHead}>
				<SchedulerIcon />
				{at === undefined ? (
					<span>{t("entryLabel")}</span>
				) : (
					<Link href={links.href({ kind: "thing", workspace: at, thing: task })} variant="inherit">
						{t("entryLabel")}
					</Link>
				)}
			</div>
			<p className={styles.prompt}>{prompt}</p>
		</div>
	);
}
