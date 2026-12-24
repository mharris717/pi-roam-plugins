import assert from "node:assert/strict";
import { beforeEach, it } from "node:test";
import { healthWaitMs, RollbackFailure, recreate, type UpgradeDocker } from "../upgrade.ts";

const OLD = {
	Id: "old",
	Name: "/app",
	Image: "sha256:1",
	State: { Running: true },
	Config: { Image: "app:1" },
	HostConfig: { NetworkMode: "front" },
	NetworkSettings: { Networks: { front: {}, back: {} } },
};
const OPTIONS = { waitMs: 5_000, suffix: "x" };

let calls: string[];
let states: object[];
let failing: Set<string>;
const docker: UpgradeDocker = {
	inspect: async () => (states.length > 1 ? states.shift()! : states[0]!),
	inspectImage: async () => null,
	create: async (name) => note(`create ${name}`, "new"),
	connect: async (network, id) => note(`connect ${network} ${id}`),
	rename: async (id, name) => note(`rename ${id} ${name}`),
	start: async (id) => note(`start ${id}`),
	stop: async (id) => note(`stop ${id}`),
	remove: async (id) => note(`remove ${id}`),
	sleep: async () => {},
};

function note<T = void>(call: string, answer?: T): T {
	calls.push(call);
	if (failing.has(call)) throw new Error(`${call} failed`);
	return answer as T;
}

beforeEach(() => {
	calls = [];
	states = [{ State: { Running: true } }];
	failing = new Set();
});

it("removes the old container only once the new one runs", async () => {
	const outcome = await recreate(docker, OLD, "app:2", OPTIONS);
	assert.deepEqual([outcome.status, outcome.id, outcome.previousId], ["upgraded", "new", "old"]);
	assert.deepEqual(calls, [
		"rename old app-before-upgrade-x",
		"create app",
		"connect back new",
		"stop old",
		"start new",
		"remove old",
	]);
});

const BACK = ["remove new", "rename old app", "start old"];

it("puts the old container back when the new one stops", async () => {
	states = [{ State: { Running: true } }, { State: { Running: false, ExitCode: 3 } }];
	const outcome = await recreate(docker, OLD, "app:2", OPTIONS);
	assert.deepEqual([outcome.status, outcome.id], ["rolled-back", "old"]);
	assert.match(outcome.reason ?? "", /exit code 3/);
	assert.deepEqual(calls.slice(-3), BACK);
});

it("puts the old container back when the new one is unhealthy, restarts in a loop, or can't start", async () => {
	for (const state of [
		{ State: { Running: true, Health: { Status: "unhealthy" } } },
		{ State: { Running: true }, RestartCount: 1 },
	]) {
		calls = [];
		states = [state];
		assert.equal((await recreate(docker, OLD, "app:2", OPTIONS)).status, "rolled-back");
		assert.deepEqual(calls.slice(-3), BACK);
	}
	calls = [];
	failing = new Set(["start new"]);
	assert.equal((await recreate(docker, OLD, "app:2", OPTIONS)).status, "rolled-back");
	assert.deepEqual(calls.slice(-3), BACK);
});

it("never stops the old container when the new one can't be made", async () => {
	failing = new Set(["create app"]);
	assert.equal((await recreate(docker, OLD, "app:2", OPTIONS)).status, "rolled-back");
	assert.deepEqual(calls, ["rename old app-before-upgrade-x", "create app", "rename old app"]);
});

it("says which container to start by hand when the old one can't be put back", async () => {
	failing = new Set(["start new", "start old"]);
	await assert.rejects(recreate(docker, OLD, "app:2", OPTIONS), (error) => {
		assert.ok(error instanceof RollbackFailure);
		assert.match(error.message, /old container is old/);
		return true;
	});
});

it("leaves a stopped container stopped", async () => {
	const outcome = await recreate(docker, { ...OLD, State: { Running: false } }, "app:2", OPTIONS);
	assert.deepEqual([outcome.status, outcome.running], ["upgraded", false]);
	assert.ok(!calls.some((call) => call.startsWith("start")));
});

it("waits for a health check, and gives up one that never passes", async () => {
	states = [
		{ State: { Running: true, Health: { Status: "starting" } } },
		{ State: { Running: true, Health: { Status: "healthy" } } },
	];
	assert.equal((await recreate(docker, OLD, "app:2", OPTIONS)).health, "healthy");
	calls = [];
	states = [{ State: { Running: true, Health: { Status: "starting" } } }];
	const outcome = await recreate(docker, OLD, "app:2", OPTIONS);
	assert.equal(outcome.status, "rolled-back");
	assert.match(outcome.reason ?? "", /hadn't passed after 5 s/);
	assert.deepEqual(calls.slice(-3), BACK);
});

it("gives a health check the time it allows itself when nobody says how long", async () => {
	const seconds = (count: number) => count * 1e9;
	const Healthcheck = { StartPeriod: seconds(60), Interval: seconds(10), Timeout: seconds(5), Retries: 2 };
	assert.equal(healthWaitMs(Healthcheck), 95_000);
	assert.equal(healthWaitMs({}), 185_000, "Docker's defaults");
	assert.equal(healthWaitMs({ StartPeriod: seconds(3600) }), 600_000, "no longer than ten minutes");

	const starting = { State: { Running: true, Health: { Status: "starting" } }, Config: { Healthcheck } };
	states = [
		...Array.from({ length: 80 }, () => starting),
		{ ...starting, State: { Running: true, Health: { Status: "healthy" } } },
	];
	const outcome = await recreate(docker, OLD, "app:2", { ...OPTIONS, waitMs: undefined });
	assert.deepEqual([outcome.status, outcome.health], ["upgraded", "healthy"]);
});

it("refuses containers it couldn't put back, touching nothing", async () => {
	await assert.rejects(recreate(docker, { ...OLD, HostConfig: { AutoRemove: true } }, "app:2", OPTIONS), /--rm/);
	await assert.rejects(
		recreate(docker, { ...OLD, State: { Running: true, Paused: true } }, "app:2", OPTIONS),
		/paused/,
	);
	assert.deepEqual(calls, []);
});
