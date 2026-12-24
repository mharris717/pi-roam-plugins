// The agent tools' lines in the transcript: what each call does or did, and the name it was given, in place of the
// tool's full name and its thing's id.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { EndpointKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { shownName } from "./shown-name.ts";

/** Each tool: its line's icon, its words once done and until then, and the argument the line names after them. */
const CARDS: readonly (readonly [string, Label["kind"], MessageData, MessageData, string?])[] = [
	["endpoint-list", "read", messages.message("cardEndpointList"), messages.message("cardEndpointListNow")],
	[
		"endpoint-resolve",
		"read",
		messages.message("cardEndpointResolve"),
		messages.message("cardEndpointResolveNow"),
		"environment",
	],
	[
		"endpoint-inspect",
		"read",
		messages.message("cardEndpointInspect"),
		messages.message("cardEndpointInspectNow"),
		"environment",
	],
	[
		"endpoint-ping",
		"read",
		messages.message("cardEndpointPing"),
		messages.message("cardEndpointPingNow"),
		"environment",
	],
	[
		"endpoint-docker-info",
		"read",
		messages.message("cardEndpointDockerInfo"),
		messages.message("cardEndpointDockerInfoNow"),
		"environment",
	],
	[
		"endpoint-docker-version",
		"read",
		messages.message("cardEndpointDockerVersion"),
		messages.message("cardEndpointDockerVersionNow"),
		"environment",
	],
	[
		"endpoint-system-df",
		"read",
		messages.message("cardEndpointSystemDf"),
		messages.message("cardEndpointSystemDfNow"),
		"environment",
	],
	["stack-list", "read", messages.message("cardStackList"), messages.message("cardStackListNow")],
	["stack-resolve", "read", messages.message("cardStackResolve"), messages.message("cardStackResolveNow"), "stack"],
	["stack-file", "read", messages.message("cardStackFile"), messages.message("cardStackFileNow"), "stack"],
	[
		"stack-create-standalone",
		"tool",
		messages.message("cardStackCreateStandalone"),
		messages.message("cardStackCreateStandaloneNow"),
		"name",
	],
	["stack-update", "edit", messages.message("cardStackUpdate"), messages.message("cardStackUpdateNow"), "stack"],
	[
		"stack-pull-and-update",
		"tool",
		messages.message("cardStackPullAndUpdate"),
		messages.message("cardStackPullAndUpdateNow"),
		"stack",
	],
	["stack-start", "tool", messages.message("cardStackStart"), messages.message("cardStackStartNow"), "stack"],
	["stack-stop", "tool", messages.message("cardStackStop"), messages.message("cardStackStopNow"), "stack"],
	["stack-delete", "tool", messages.message("cardStackDelete"), messages.message("cardStackDeleteNow"), "stack"],
	["container-list", "read", messages.message("cardContainerList"), messages.message("cardContainerListNow")],
	[
		"container-resolve",
		"read",
		messages.message("cardContainerResolve"),
		messages.message("cardContainerResolveNow"),
		"container",
	],
	[
		"container-inspect",
		"read",
		messages.message("cardContainerInspect"),
		messages.message("cardContainerInspectNow"),
		"container",
	],
	[
		"container-compose",
		"read",
		messages.message("cardContainerCompose"),
		messages.message("cardContainerComposeNow"),
		"container",
	],
	[
		"container-mounts",
		"read",
		messages.message("cardContainerMounts"),
		messages.message("cardContainerMountsNow"),
		"container",
	],
	[
		"container-logs",
		"read",
		messages.message("cardContainerLogs"),
		messages.message("cardContainerLogsNow"),
		"container",
	],
	[
		"container-stats",
		"read",
		messages.message("cardContainerStats"),
		messages.message("cardContainerStatsNow"),
		"container",
	],
	[
		"container-start",
		"tool",
		messages.message("cardContainerStart"),
		messages.message("cardContainerStartNow"),
		"container",
	],
	[
		"container-stop",
		"tool",
		messages.message("cardContainerStop"),
		messages.message("cardContainerStopNow"),
		"container",
	],
	[
		"container-restart",
		"tool",
		messages.message("cardContainerRestart"),
		messages.message("cardContainerRestartNow"),
		"container",
	],
	[
		"container-exec",
		"command",
		messages.message("cardContainerExec"),
		messages.message("cardContainerExecNow"),
		"container",
	],
	[
		"container-upgrade",
		"tool",
		messages.message("cardContainerUpgrade"),
		messages.message("cardContainerUpgradeNow"),
		"container",
	],
	[
		"container-delete",
		"tool",
		messages.message("cardContainerDelete"),
		messages.message("cardContainerDeleteNow"),
		"container",
	],
	[
		"container-upgrade-many",
		"tool",
		messages.message("cardContainerUpgradeMany"),
		messages.message("cardContainerUpgradeManyNow"),
	],
	["image-list", "read", messages.message("cardImageList"), messages.message("cardImageListNow")],
	["image-inspect", "read", messages.message("cardImageInspect"), messages.message("cardImageInspectNow"), "image"],
	["image-pull", "tool", messages.message("cardImagePull"), messages.message("cardImagePullNow"), "image"],
	[
		"image-update-check",
		"read",
		messages.message("cardImageUpdateCheck"),
		messages.message("cardImageUpdateCheckNow"),
		"image",
	],
	["image-delete", "tool", messages.message("cardImageDelete"), messages.message("cardImageDeleteNow"), "image"],
	["image-prune", "tool", messages.message("cardImagePrune"), messages.message("cardImagePruneNow")],
	["network-list", "read", messages.message("cardNetworkList"), messages.message("cardNetworkListNow")],
	[
		"network-inspect",
		"read",
		messages.message("cardNetworkInspect"),
		messages.message("cardNetworkInspectNow"),
		"network",
	],
	["network-create", "tool", messages.message("cardNetworkCreate"), messages.message("cardNetworkCreateNow"), "name"],
	[
		"network-delete",
		"tool",
		messages.message("cardNetworkDelete"),
		messages.message("cardNetworkDeleteNow"),
		"network",
	],
	["volume-list", "read", messages.message("cardVolumeList"), messages.message("cardVolumeListNow")],
	[
		"volume-inspect",
		"read",
		messages.message("cardVolumeInspect"),
		messages.message("cardVolumeInspectNow"),
		"volume",
	],
	["volume-create", "tool", messages.message("cardVolumeCreate"), messages.message("cardVolumeCreateNow"), "name"],
	["volume-delete", "tool", messages.message("cardVolumeDelete"), messages.message("cardVolumeDeleteNow"), "volume"],
	["volume-prune", "tool", messages.message("cardVolumePrune"), messages.message("cardVolumePruneNow")],
	["request", "tool", messages.message("cardRequest"), messages.message("cardRequestNow"), "path"],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, done, now, key] of CARDS) {
		const line = (call: CardCall, verb: MessageData): Label => {
			const object = named(call, key);
			return object === undefined ? { kind, verb } : { kind, verb, object };
		};
		toolCard(self, agentTool(EndpointKind.name, tool), {
			// Pi Roam asks for these words too while a call waits for a person.
			describe: (call) => line(call, call.status === "parked" ? now : done),
			running: (call) => line(call, now),
		});
	}
}

/**
 * What the call names in its argument `key`. A finished script's call keeps it as its `subject`: its arguments may be
 * cut.
 */
function named({ args, subject }: CardCall, key: string | undefined): string | undefined {
	if (key === undefined) return undefined;
	const value = subject?.shown ?? (args.kind === "object" ? args.value[key] : undefined);
	return shownName(value);
}
