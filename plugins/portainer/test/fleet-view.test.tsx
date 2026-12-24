// The endpoint's fleet page on page stand-ins: what it shows, which ticks its buttons need, and where a refusal goes.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, invalid } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { EndpointKind, FleetView, type Health } from "../contract.ts";
import type { ContainerRow, EnvironmentRow, StackRow } from "../rows.ts";
import portainerWeb from "../web.tsx";

const pi = ids.workspace("pi");
const endpoint = ids.thing("e1", EndpointKind);
const ADDRESS = "https://portainer.example:9443";
const HEALTH: Health = { status: "ok", version: "2.45.6", environments: 2, message: null, checkedAt: null };

const environment = (id: number, name: string): EnvironmentRow => ({
	id,
	name,
	type: "docker",
	docker: true,
	status: "up",
	url: null,
	dockerVersion: "29.0.0",
	swarm: false,
	containers: { total: 4, running: 3, stopped: 1, unhealthy: 1 },
	stacks: 1,
	images: 4,
	volumes: 0,
	snapshotAt: null,
});
const container = (name: string, more: Partial<ContainerRow> = {}): ContainerRow => ({
	id: name.padEnd(64, "0"),
	name,
	image: `${name}:1`,
	state: "running",
	status: "Up 2 hours",
	health: null,
	stack: null,
	service: null,
	swarmService: null,
	createdAt: null,
	ports: [],
	portainer: false,
	...more,
});
const blog: StackRow = {
	id: 1,
	name: "blog",
	environmentId: 1,
	status: "active",
	type: "compose",
	source: "file",
	repository: null,
	variableNames: [],
	updatedAt: null,
	error: null,
};

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let calls: { readonly workflow: string; readonly params: unknown }[];
let hasKey: ReturnType<typeof standInValue<boolean>>;
let answers: Record<string, (params: Record<string, unknown>) => unknown>;

beforeEach(async () => {
	calls = [];
	hasKey = standInValue<boolean>(true);
	answers = {
		"endpoint.list": () => [environment(1, "local"), environment(2, "edge")],
		"stack.list": ({ environment }) => (environment === 1 ? [blog] : []),
		"container.list": ({ environment }) =>
			environment === 1
				? [
						container("proxy"),
						container("old", { state: "exited", status: "Exited (0) 3 days ago" }),
						container("blog-web-1", { stack: "blog", health: "unhealthy" }),
						container("portainer", { portainer: true }),
						container("cache"),
						container("mail"),
					]
				: [container("sensor")],
		"container.logs": () => ({
			lines: [{ time: "2026-12-23T10:00:00Z", stream: "stdout", text: "listening on 80" }],
			next: null,
			truncated: false,
		}),
		"container.stats": () => ({
			cpuPercent: 12.5,
			memoryBytes: 256 * 1024 ** 2,
			memoryLimitBytes: 2 * 1024 ** 3,
			receivedBytes: 1500,
			sentBytes: 0,
		}),
		"container.restart": () => ({ id: "x", state: "running" }),
	};
	const answer = async ({ workflow, params }: { workflow: string; params: Record<string, unknown> }) => {
		calls.push({ workflow, params });
		const make = answers[workflow];
		if (make === undefined) throw invalid("args", `no answer for ${workflow}`);
		return { result: make(params) as never };
	};
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [
					{
						thing: endpoint,
						kind: EndpointKind.name,
						name: "Fleet",
						ticks: ["read", "inspect", "operate", "edit"],
					},
				],
			},
			serve: [
				standIn(EndpointKind, ({ self }) => ({
					url: () => standInValue(ADDRESS).watch(self),
					allowInsecureTls: () => standInValue<boolean>(false).watch(self),
					hasKey: () => hasKey.watch(self),
					health: () => standInValue<Health>(HEALTH).watch(self),
					check: async () => HEALTH,
					look: answer,
					examine: answer,
					run: answer,
					configure: async () => HEALTH,
					clearKey: async () => null,
					send: async () => ({ status: 200, body: null }),
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.portainer", facet: portainerWeb }],
			address: `/w/${pi}/t/${endpoint}?view=${FleetView}`,
		},
		context,
	);
	page.render(<Page />);
});
afterEach(() => page.close(context));

const named = (name: string) => page.screen.queryByRole("button", { name }) !== null;
const row = (name: string) => document.querySelector(`[data-portainer-container="${name}"]`);

it("shows an environment's stacks and containers, and filters them", async () => {
	await page.screen.findByRole("button", { name: "Restart proxy" });
	assert.match(document.querySelector("[data-portainer-fleet]")?.textContent ?? "", /5 of 6 .*1 unhealthy/);
	assert.ok(document.querySelector('[data-portainer-stack="blog"]') !== null);
	assert.ok(named("Start old") && !named("Stop old"), "a stopped container can only be started");
	assert.ok(named("Upgrade proxy"));
	assert.ok(!named("Upgrade blog-web-1"), "a stack's container is redeployed with its stack");
	assert.ok(!named("Stop portainer") && named("Logs portainer"), "Portainer itself isn't changed through Portainer");

	const filter = document.querySelector<HTMLInputElement>(
		"[data-portainer-filter] input, input[data-portainer-filter]",
	);
	assert.ok(filter !== null);
	await page.user.type(filter, "blog");
	await waitFor(() => assert.ok(row("proxy") === null));
	assert.ok(row("blog-web-1") !== null);
	assert.deepEqual(page.errors, []);
});

it("offers only what the viewer's ticks allow", async () => {
	await page.screen.findByRole("button", { name: "Restart proxy" });
	page.behavior.setTicks(endpoint, ["read", "inspect"]);
	await waitFor(() => assert.ok(!named("Restart proxy") && !named("Redeploy blog") && !named("Start old")));
	assert.ok(named("Logs proxy") && named("Compose file blog"));
	page.behavior.setTicks(endpoint, ["read"]);
	await waitFor(() => assert.ok(!named("Logs proxy") && !named("Compose file blog")));
	await page.user.click(page.screen.getByRole("button", { name: "Live use proxy" }));
	await page.screen.findByText(/CPU 12\.5%/);
	assert.ok(document.querySelector("[data-portainer-logs]") === null);
	assert.ok(row("proxy") !== null, "the fleet stays in view");
	page.behavior.setTicks(endpoint, []);
	await waitFor(() => assert.ok(row("proxy") === null));
	assert.deepEqual(page.errors, []);
});

it("restarts a container only once that is confirmed", async () => {
	await page.user.click(await page.screen.findByRole("button", { name: "Restart proxy" }));
	assert.ok(!calls.some(({ workflow }) => workflow === "container.restart"));
	await page.user.click(await page.screen.findByRole("button", { name: "Restart" }));
	await waitFor(() =>
		assert.deepEqual(calls.find(({ workflow }) => workflow === "container.restart")?.params, {
			environment: 1,
			container: container("proxy").id,
		}),
	);
});

it("says why an action was refused", async () => {
	answers["container.stop"] = () => {
		throw invalid("args", "Portainer says no");
	};
	await page.user.click(await page.screen.findByRole("button", { name: "Stop proxy" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Stop" }));
	await waitFor(() => assert.ok(document.querySelector("[data-error-line]") !== null, "the refusal's line"));
	assert.ok(row("proxy") !== null);
});

it("says what an upgrade came to", async () => {
	answers["container.upgrade"] = () => ({ status: "rolled-back", reason: "It exited with code 7." });
	await page.user.click(await page.screen.findByRole("button", { name: "Upgrade proxy" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Upgrade" }));
	await waitFor(() => assert.match(row("proxy")?.querySelector("output")?.textContent ?? "", /exited with code 7/));
});

it("shows a container's log lines", async () => {
	await page.user.click(await page.screen.findByRole("button", { name: "Logs proxy" }));
	await page.screen.findByText("listening on 80");
	await page.screen.findByText(/CPU 12\.5% · Memory 256 MiB of 2 GiB · Network 1\.5 kB in/);
	assert.ok(calls.some(({ workflow }) => workflow === "container.logs"));
});

it("asks for a key before anything else", async () => {
	await page.screen.findByRole("button", { name: "Restart proxy" });
	hasKey.set(false);
	await waitFor(() => assert.ok(document.querySelector("[data-portainer-no-key]") !== null));
	assert.ok(document.querySelector("[data-portainer-open-settings]") !== null);
	page.behavior.setTicks(endpoint, ["read"]);
	await waitFor(() => assert.ok(document.querySelector("[data-portainer-open-settings]") === null));
	assert.ok(document.querySelector("[data-portainer-no-key]") !== null);
});

it("upgrades one container of a project Portainer doesn't manage, and never a Swarm task", async () => {
	answers["container.list"] = () => [
		container("shop-web-1", { stack: "shop" }),
		container("svc.1.abc", { swarmService: "svc" }),
	];
	answers["container.upgrade"] = () => ({ status: "upgraded", reason: null });
	const upgrade = await page.screen.findByRole("button", { name: "Upgrade shop-web-1" });
	assert.ok(!named("Upgrade svc.1.abc") && named("Restart svc.1.abc"));
	await page.user.click(upgrade);
	assert.match(document.body.textContent ?? "", /belongs to the Compose project shop/);
	await page.user.click(await page.screen.findByRole("button", { name: "Upgrade" }));
	await waitFor(() =>
		assert.deepEqual(calls.find(({ workflow }) => workflow === "container.upgrade")?.params, {
			environment: 1,
			container: container("shop-web-1").id,
			allowStack: true,
		}),
	);
});
