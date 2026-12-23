// Localised UI strings for `rcarmo.telemetry` (sentence case per Pi Roam `docs/names.md`).

import { telemetryPlugin } from "./plugin.ts";

export const messages = telemetryPlugin.messages({
	en: {
		sectionTitle: "Telemetry",
		commandOpenSettings: "Open telemetry settings...",
		ownerOnly: "Only the Pi owner can view or configure Graphite telemetry export.",
		sectionNote:
			"Export recorded session, subagent, compaction, and model-tool token metrics to a Graphite Carbon receiver. Only token counts, cache ratios, estimated API-equivalent USD costs, and provider/model identifiers are sent.",
		enableLabel: "Export token usage",
		enableNote: "Collect new usage from active sessions and deliver interval sums to Graphite.",
		hostLabel: "Graphite host",
		hostPlaceholder: "192.168.1.250 or graphite.local",
		portLabel: "Carbon TCP port",
		prefixLabel: "Metric prefix",
		instanceLabel: "Instance name",
		intervalLabel: "Export interval (minutes)",
		previewLabel: "Metric path prefix",
		securityNote:
			"Carbon plaintext TCP has no TLS or authentication; use a trusted local network or secure tunnel. Existing history before enabling and turns run while disabled are excluded.",
		saveAction: "Save settings",
		testAction: "Test connection",
		flushAction: "Flush now",
		discardAction: "Discard pending exports",
		confirmDiscardAction: "Confirm discard",
		cancelDiscardAction: "Keep queued exports",
		savedNotice: "Telemetry settings saved.",
		testedNotice: "TCP connection succeeded. Carbon does not acknowledge stored metrics; settings were not saved.",
		flushedEmptyNotice: "No pending token metrics to flush.",
		flushedNotice: "Delivered queued metrics to Graphite.",
		discardedNotice: "Discarded pending telemetry series and queued batches.",
		statusHeading: "Delivery status",
		statusEnabled: "Enabled",
		statusDisabled: "Disabled",
		stateLabel: "State",
		pendingSeriesLabel: "Pending provider/model series",
		queuedBatchesLabel: "Queued Carbon batches",
		droppedBatchesLabel: "Dropped batches",
		lastDeliveryLabel: "Last delivery",
		lastDeliveryNever: "None yet",
		retentionNote: "Pending Carbon batches retry for up to 7 days or 10 MiB across restarts.",
	},
});
