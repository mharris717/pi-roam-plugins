// What the parts of a repository's page hand each other.

import type { ThingViewProps } from "@earendil-works/pi-roam/v1/web";
import type { RepositoryKind, Snapshot } from "./contract.ts";
import { formatTime } from "./format.ts";

export const REPOSITORY_READ = ["connection", "next", "runs", "progress"] as const;

export type RepositoryProps = ThingViewProps<typeof RepositoryKind, typeof REPOSITORY_READ>;
export type HeldRepository = RepositoryProps["held"];
export type Reading = NonNullable<HeldRepository["can"]["read"]>;

/** What a drill starts from when a folder's button opens it. */
export type DrillStart = { readonly snapshot: string; readonly path: string };

/** A snapshot as a list to pick from names it. */
export function labelOf(snapshot: Snapshot): string {
	return `${formatTime(snapshot.time)} · ${snapshot.host} · ${snapshot.shortId}`;
}
