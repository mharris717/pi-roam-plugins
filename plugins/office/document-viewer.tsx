// The Word viewer: the document as one long page, its notes and its reviewers' comments after it.

import { Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { FileViewer, FileViewerProps } from "@earendil-works/pi-roam/v1/web/files";
import { Blocks, type Sizing } from "./blocks.tsx";
import { readWord } from "./docx.ts";
import { extensionsOf } from "./formats.ts";
import { messages } from "./messages.ts";
import { keyed } from "./model.ts";
import styles from "./office.module.css";
import { officePlugin } from "./plugin.ts";
import { useDocument } from "./viewer-load.ts";

export const DOCUMENT_VIEWER: FileViewer = {
	viewer: officePlugin.id("document"),
	title: messages.message("viewerDocument"),
	extensions: extensionsOf("docx"),
	holds: "bytes",
	component: DocumentViewer,
};

const POINTS: Sizing = (points) => `${points}pt`;

function DocumentViewer(props: FileViewerProps) {
	const { t } = useMessages(messages);
	const open = useDocument(props, readWord);
	if (open === undefined) return null;
	const { file, value } = open;
	const { blocks, notes, comments } = value;
	if (blocks.length === 0) return <Text>{t("empty")}</Text>;
	return (
		<article className={styles.page} data-office-document="">
			<Blocks blocks={blocks} file={file} sizing={POINTS} />
			{notes.length === 0 ? null : (
				<ol className={styles.notes} data-office-notes="">
					{notes.map(({ label, blocks: note }) => (
						<li key={label} value={Number(label)}>
							<Blocks blocks={note} file={file} sizing={POINTS} />
						</li>
					))}
				</ol>
			)}
			{comments.length === 0 ? null : (
				<section className={styles.comments} data-office-comments="">
					<h2>{t("comments")}</h2>
					{keyed(comments).map(({ key, item: { author, text, on } }) => (
						<blockquote key={key}>
							{on === "" ? null : <q>{on}</q>}
							<p>
								<strong>{author}</strong> {text}
							</p>
						</blockquote>
					))}
				</section>
			)}
		</article>
	);
}
