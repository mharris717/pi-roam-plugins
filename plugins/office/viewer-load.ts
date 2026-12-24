// What the viewers share: a file's bytes downloaded and opened once, its failure said in the reader's language, and its
// pictures as blob addresses for as long as they show.

import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { FileViewerProps, ViewedFile } from "@earendil-works/pi-roam/v1/web/files";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { DocumentFailure, type FailureCode, failureOf } from "./failure.ts";
import { useFollowed } from "./follow.ts";
import { FILE_MAX } from "./formats.ts";
import { messages } from "./messages.ts";
import { openPackage, type PackageFile, type Picture } from "./package-file.ts";

const FAILURES = {
	"too-large": "failedTooLarge",
	damaged: "failedDamaged",
	protected: "failedProtected",
	legacy: "failedLegacy",
	unsupported: "failedUnsupported",
} as const satisfies Record<FailureCode, string>;

/** A document opened: its package, and what the viewer made of it. */
export type Open<T> = { readonly file: PackageFile; readonly value: T };

type Outcome<T> = { readonly value: T } | { readonly failure: FailureCode | "load" };

/** Viewed file `file` opened as an Office package and read by `read`, as `useBytes` reads it. */
export function useDocument<T>(props: FileViewerProps, read: (file: PackageFile) => T): Open<T> | undefined {
	const open = useCallback(
		(bytes: Uint8Array): Open<T> => {
			const file = openPackage(bytes);
			return { file, value: read(file) };
		},
		[read],
	);
	return useBytes(props, open);
}

/**
 * The bytes of viewed file `file` read by `read` (a function that stays the same), `undefined` while they first load or
 * after that failed; how it stands goes to `onStatus`. A file written again is read again, what was read before staying
 * until then, so that the viewer keeps its place in it.
 */
export function useBytes<T>({ file, onStatus }: FileViewerProps, read: (bytes: Uint8Array) => T): T | undefined {
	const { t } = useMessages(messages);
	const action = useAction();
	const { written, missed } = useFollowed(file);
	const [outcome, setOutcome] = useState<Outcome<T>>();
	const load = useEffectEvent((given: ViewedFile | undefined, by: typeof read, signal: AbortSignal) =>
		action.overlap((ctx) => opened(given ?? file, by, withAbortSignal(signal, ctx))),
	);
	// A file that can't be followed is read again when the pane hands over new facts of it.
	const facts = written?.stamp === undefined ? file : undefined;
	useEffect(() => {
		if (written === undefined) return;
		const aborted = new AbortController();
		void load(facts, read, aborted.signal).then((result) => {
			if (aborted.signal.aborted) return;
			const next: Outcome<T> = result.kind === "done" ? result.value : { failure: "load" };
			const lost = "failure" in next && next.failure === "load";
			if (lost) missed();
			// What was read before stays while a reading fails on the way.
			setOutcome((now) => (lost && now !== undefined && "value" in now ? now : next));
		});
		return () => aborted.abort();
	}, [written, facts, missed, read]);
	const failure = outcome !== undefined && "failure" in outcome ? outcome.failure : undefined;
	const shown = outcome !== undefined && failure === undefined;
	useEffect(() => {
		if (failure !== undefined)
			onStatus({ kind: "failed", text: t(failure === "load" ? "failedLoad" : FAILURES[failure]) });
		else if (shown) onStatus({ kind: "shown" });
	}, [failure, shown, onStatus, t]);
	return outcome === undefined || "failure" in outcome ? undefined : outcome.value;
}

async function opened<T>(file: ViewedFile, read: (bytes: Uint8Array) => T, ctx: Context): Promise<Outcome<T>> {
	try {
		const response = await fetch(await file.url("once", ctx), { signal: ctx.abortSignal ?? null });
		if (!response.ok) return { failure: "load" };
		// The file may have grown since the pane learned its size.
		const size = Number(response.headers.get("content-length") ?? file.size);
		if (size > FILE_MAX) {
			await response.body?.cancel();
			throw new DocumentFailure("too-large", "the file is too large");
		}
		const bytes = new Uint8Array(await response.arrayBuffer());
		try {
			return { value: read(bytes) };
		} catch (error) {
			return { failure: failureOf(error).code };
		}
	} catch (error) {
		if (error instanceof DocumentFailure) return { failure: error.code };
		throw error;
	}
}

/** The most bytes of a drawing in SVG that is shown: its address holds all of it. */
const DRAWING_MAX = 8 * 1024 * 1024;

/**
 * An address holding `bytes`, a drawing in SVG. Unlike a blob's, it belongs to no site: opened in a tab of its own, where
 * a drawing is a document that may run scripts, it reaches nothing of Pi Roam's.
 */
function drawingUrl(bytes: Uint8Array): string | undefined {
	if (bytes.length > DRAWING_MAX) return undefined;
	let binary = "";
	for (let at = 0; at < bytes.length; at += 8_192) binary += String.fromCharCode(...bytes.subarray(at, at + 8_192));
	return `data:image/svg+xml;base64,${btoa(binary)}`;
}

/** An address of `picture` in `file` while the caller shows; `undefined` until it is there or when it can't be. */
export function usePicture(file: PackageFile, picture: Picture | undefined): string | undefined {
	const [url, setUrl] = useState<string>();
	const { part, type } = picture ?? {};
	useEffect(() => {
		if (part === undefined || type === undefined) return;
		let made: string | undefined;
		try {
			const bytes = file.bytes(part);
			if (bytes !== undefined)
				made =
					type === "image/svg+xml" ? drawingUrl(bytes) : URL.createObjectURL(new Blob([bytes.slice()], { type }));
		} catch {
			// One damaged picture leaves the rest of the document as it is.
		}
		setUrl(made);
		return () => {
			if (made?.startsWith("blob:")) URL.revokeObjectURL(made);
		};
	}, [file, part, type]);
	return url;
}
