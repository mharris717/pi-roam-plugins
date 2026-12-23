#!/usr/bin/env bun
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

export function selectPluginsForChangedFiles(changedFiles: readonly string[], allSlugs: readonly string[]): string[] {
	if (changedFiles.length === 0) return [...allSlugs];
	const touched = new Set<string>();
	for (const file of changedFiles) {
		if (file === "catalog.json" || file === "README.md" || file.startsWith("docs/")) {
			continue;
		}
		const match = /^plugins\/([^/]+)\//.exec(file);
		if (match && allSlugs.includes(match[1]!)) {
			touched.add(match[1]!);
			continue;
		}
		// Any shared script, root package.json, or workflow change runs all plugin checks.
		return [...allSlugs];
	}
	return touched.size > 0 ? [...touched].sort() : [...allSlugs];
}

async function listSlugs(repoRoot: string): Promise<string[]> {
	const entries = await readdir(join(repoRoot, "plugins"), { withFileTypes: true });
	return entries.filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort();
}

if (import.meta.main) {
	const repoRoot = resolve(import.meta.dir, "..");
	const slugs = await listSlugs(repoRoot);
	const eventName = process.env.EVENT_NAME ?? "";
	const baseSha = process.env.BASE_SHA ?? "";
	const headSha = process.env.HEAD_SHA ?? "";

	let selected = slugs;
	if (eventName === "pull_request" && baseSha && headSha) {
		const proc = Bun.spawn(["git", "diff", "--name-only", `${baseSha}...${headSha}`], {
			cwd: repoRoot,
			stdout: "pipe",
			stderr: "pipe",
		});
		const out = await new Response(proc.stdout).text();
		if ((await proc.exited) === 0) {
			const files = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
			selected = selectPluginsForChangedFiles(files, slugs);
		}
	}

	const csv = selected.join(",");
	if (process.env.GITHUB_OUTPUT) {
		await Bun.write(process.env.GITHUB_OUTPUT, `plugins=${csv}\n`);
	} else {
		console.log(csv);
	}
}
