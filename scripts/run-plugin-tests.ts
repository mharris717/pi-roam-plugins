#!/usr/bin/env bun
import { existsSync, realpathSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dir, "..");

function resolveNodeBin(): string {
	if (process.env.PI_NODE_BIN && existsSync(process.env.PI_NODE_BIN)) {
		return process.env.PI_NODE_BIN;
	}
	const piRoamOnPath = Bun.which("pi-roam");
	if (piRoamOnPath) {
		try {
			const releaseDir = dirname(dirname(realpathSync(piRoamOnPath)));
			const siblingNode = join(releaseDir, "node", "bin", "node");
			if (existsSync(siblingNode)) return siblingNode;
			const currentNode = join(dirname(dirname(releaseDir)), "current", "node", "bin", "node");
			if (existsSync(currentNode)) return currentNode;
		} catch {
			// Fall back to system node on PATH.
		}
	}
	return "node";
}

const nodeBin = resolveNodeBin();
const filterEnv = (process.env.SELECTED_PLUGINS ?? "")
	.split(",")
	.map((s) => s.trim())
	.filter(Boolean);

const entries = await readdir(join(repoRoot, "plugins"), { withFileTypes: true });
const allSlugs = entries.filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort();
const slugs = filterEnv.length > 0 ? allSlugs.filter((s) => filterEnv.includes(s)) : allSlugs;

for (const slug of slugs) {
	const testDir = join(repoRoot, "plugins", slug, "test");
	if (!existsSync(testDir)) continue;
	const files = await readdir(testDir);
	const serverTests = files.filter((f) => f.endsWith(".test.ts")).map((f) => join(testDir, f));
	const pageTests = files.filter((f) => f.endsWith(".test.tsx")).map((f) => join(testDir, f));

	if (serverTests.length > 0) {
		console.log(`Running server tests for plugins/${slug}...`);
		const proc = Bun.spawn(
			[
				nodeBin,
				"--disable-warning=ExperimentalWarning",
				"--import",
				"@earendil-works/pi-roam/v1/testing/register",
				"--test",
				"--test-timeout=120000",
				...serverTests,
			],
			{ cwd: repoRoot, stdout: "inherit", stderr: "inherit" },
		);
		if ((await proc.exited) !== 0) process.exit(1);
	}

	if (pageTests.length > 0) {
		console.log(`Running page tests for plugins/${slug}...`);
		const proc = Bun.spawn(
			[
				nodeBin,
				"--disable-warning=ExperimentalWarning",
				"--import",
				"@earendil-works/pi-roam/v1/testing/page",
				"--test",
				"--test-timeout=120000",
				"--test-force-exit",
				...pageTests,
			],
			{ cwd: repoRoot, stdout: "inherit", stderr: "inherit" },
		);
		if ((await proc.exited) !== 0) process.exit(1);
	}
}
