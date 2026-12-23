import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, deny } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { PageRoot } from "@earendil-works/pi-roam/v1/web/kit";
import { fireEvent, waitFor } from "@testing-library/dom";
import { TelemetryAdmin, type TelemetryConfig, type TelemetryStatus, telemetryMetricPrefix } from "../contract.ts";
import telemetryWeb from "../web.tsx";

const pi = ids.workspace("pi");
const ownerPerson = ids.person("owner");
const viewerPerson = ids.person("viewer");

function Root() {
	const Page = useRegistry(PageRoot);
	return Page === undefined ? null : <Page />;
}

let page: PageStandIns | undefined;

async function startTelemetryPage(options?: { readonly isOwner?: boolean; readonly pendingSeries?: number }) {
	const isOwner = options?.isOwner ?? true;
	let currentStatus: TelemetryStatus = {
		config: {
			enabled: false,
			host: "192.168.1.250",
			port: 2003,
			prefix: "piroam",
			instance: "msr1",
			intervalMinutes: 15,
		},
		metricPrefix: "piroam.msr1.usage",
		pendingSeries: options?.pendingSeries ?? 2,
		queuedBatches: 1,
		queuedBytes: 512,
		lastSuccess: null,
		lastError: null,
		droppedBatches: 0,
	};
	const savedConfigs: TelemetryConfig[] = [];
	let testCalls = 0;
	let flushCalls = 0;
	let discardCalls = 0;

	page = await pageStandIns(
		{
			as: { person: isOwner ? ownerPerson : viewerPerson, name: isOwner ? "Owner" : "Viewer", owner: isOwner },
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
			},
			serve: [
				{
					serve: (host) => {
						host.serve(
							TelemetryAdmin,
							(_params, _principal, _admitted, self) => {
								const cell = self.writable(currentStatus);
								return {
									status: self.derive([cell], ([val]) => val),
									configure: async (next) => {
										savedConfigs.push(next);
										currentStatus = {
											...currentStatus,
											config: next,
											metricPrefix: telemetryMetricPrefix(next),
										};
										cell.set(currentStatus);
										return currentStatus;
									},
									test: async () => {
										testCalls += 1;
										return { ok: true };
									},
									flushNow: async () => {
										flushCalls += 1;
										currentStatus = {
											...currentStatus,
											pendingSeries: 0,
											queuedBatches: 0,
											queuedBytes: 0,
											lastSuccess: "2026-12-23T20:30:00.000Z",
										};
										cell.set(currentStatus);
										return { flushedBatches: 1, status: currentStatus };
									},
									discard: async () => {
										discardCalls += 1;
										currentStatus = {
											...currentStatus,
											pendingSeries: 0,
											queuedBatches: 0,
											queuedBytes: 0,
											droppedBatches: currentStatus.droppedBatches + 1,
										};
										cell.set(currentStatus);
										return currentStatus;
									},
								};
							},
							{
								admit: () => constant(isOwner ? allow({}) : deny("telemetry: owner only")),
							},
						);
					},
				},
			],
			builtIns: ["things", "chrome", "commands", "preferences"],
			facets: [{ name: "rcarmo.telemetry", facet: telemetryWeb }],
			address: "/?modal=pi.chrome.me/telemetry",
		},
		context,
	);
	page.render(<Root />);
	return {
		page,
		savedConfigs,
		counts: () => ({ testCalls, flushCalls, discardCalls }),
	};
}

beforeEach(() => {
	page = undefined;
});

afterEach(async () => {
	if (page !== undefined) {
		await page.close(context);
		page = undefined;
	}
});

it("renders Telemetry preferences, previews metric paths live, and runs test, save, flush, and discard actions", async () => {
	const harness = await startTelemetryPage({ isOwner: true, pendingSeries: 2 });

	await waitFor(() => {
		assert.ok(document.querySelector('[data-telemetry-settings="ready"]') !== null);
	});

	const preview = document.querySelector<HTMLElement>("[data-telemetry-preview]");
	assert.equal(preview?.textContent, "piroam.msr1.usage.<provider>.<model>");

	const prefixInput = document.querySelector<HTMLInputElement>('input[name="prefix"]');
	const instanceInput = document.querySelector<HTMLInputElement>('input[name="instance"]');
	assert.ok(prefixInput !== null && instanceInput !== null);

	fireEvent.change(prefixInput, { target: { value: "fleet" } });
	fireEvent.change(instanceInput, { target: { value: "ms-r1" } });
	assert.equal(preview?.textContent, "fleet.ms-r1.usage.<provider>.<model>");

	const enableToggle = document.querySelector<HTMLElement>("[data-telemetry-enable-checkbox]");
	assert.ok(enableToggle !== null);
	fireEvent.click(enableToggle);

	const testBtn = document.querySelector<HTMLButtonElement>("[data-telemetry-test]");
	assert.ok(testBtn !== null);
	fireEvent.click(testBtn);
	await waitFor(() => assert.equal(harness.counts().testCalls, 1));

	const saveBtn = document.querySelector<HTMLButtonElement>("[data-telemetry-save]");
	assert.ok(saveBtn !== null);
	fireEvent.click(saveBtn);
	await waitFor(() => {
		assert.equal(harness.savedConfigs.length, 1);
		assert.equal(document.querySelector<HTMLButtonElement>("[data-telemetry-discard]")?.disabled, false);
	});
	assert.equal(harness.savedConfigs[0]?.enabled, true);
	assert.equal(harness.savedConfigs[0]?.prefix, "fleet");
	assert.equal(harness.savedConfigs[0]?.instance, "ms-r1");

	// Two-step discard confirmation before flushing.
	const discardBtn = document.querySelector<HTMLButtonElement>("[data-telemetry-discard]");
	assert.ok(discardBtn !== null);
	fireEvent.click(discardBtn);
	const cancelBtn = await waitFor(() => {
		const el = document.querySelector<HTMLButtonElement>("[data-telemetry-cancel-discard]");
		assert.ok(el !== null);
		return el;
	});
	fireEvent.click(cancelBtn);
	assert.equal(harness.counts().discardCalls, 0);

	const flushBtn = document.querySelector<HTMLButtonElement>("[data-telemetry-flush]");
	assert.ok(flushBtn !== null);
	fireEvent.click(flushBtn);
	await waitFor(() => assert.equal(harness.counts().flushCalls, 1));
	await waitFor(() => assert.equal(document.querySelector("[data-telemetry-discard]"), null));

	assert.deepEqual(harness.page.errors, []);
});

it("shows a read-only owner notice when opened by a non-owner", async () => {
	const harness = await startTelemetryPage({ isOwner: false });

	await waitFor(() => {
		const el = document.querySelector('[data-telemetry-settings="unavailable"]');
		assert.ok(el !== null);
		assert.match(el.textContent ?? "", /owner/i);
	});

	assert.equal(document.querySelector('input[name="host"]'), null);
	assert.deepEqual(harness.page.errors, []);
});
