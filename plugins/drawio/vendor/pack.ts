#!/usr/bin/env bun
// Packs draw.io's web app into `vendor/drawio/editor.zip`, the copy of the editor this plugin ships: the files its
// browser client loads, from one pinned commit of https://github.com/jgraph/drawio (git checks what it fetches against
// that commit). Run it with `bun plugins/drawio/vendor/pack.ts` after changing `editor.json`; the same commit gives the
// same entries.

import { cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * What the client loads, relative to draw.io's `src/main/webapp`. Left out: the sources its bundles are built from, its
 * viewers for other sites, the storages it signs in to, and its template gallery.
 */
const PACKED = [
	"index.html",
	"img",
	"images",
	"js/PostConfig.js",
	"js/PreConfig.js",
	"js/app.min.js",
	"js/bootstrap.js",
	"js/elk",
	"js/extensions.min.js",
	"js/gliffy",
	"js/libavoid-js",
	"js/main.js",
	"js/mermaid",
	"js/orgchart.min.js",
	"js/plantuml",
	"js/shapes-14-6-5.min.js",
	"js/stencils.min.js",
	"js/vsd",
	"math4",
	"mxgraph/css",
	"mxgraph/images",
	"resources",
	"shapes/LICENSE",
	"stencils/LICENSE",
	"styles",
];

const HERE = join(import.meta.dir, "drawio");
const { version, commit, repository } = JSON.parse(readFileSync(join(HERE, "editor.json"), "utf8")) as {
	version: string;
	commit: string;
	repository: string;
};

function run(command: readonly string[], cwd: string): void {
	const { exitCode, stderr } = Bun.spawnSync([...command], { cwd, env: { ...process.env, TZ: "UTC" } });
	if (exitCode !== 0) throw new Error(`${command.join(" ")}\n${stderr}`);
}

const work = mkdtempSync(join(tmpdir(), "drawio-pack-"));
try {
	run(["git", "init", "-q"], work);
	run(["git", "fetch", "-q", "--depth", "1", repository, commit], work);
	run(["git", "checkout", "-q", "FETCH_HEAD"], work);
	const app = join(work, "src/main/webapp");
	if (!readFileSync(join(app, "js/app.min.js"), "utf8").includes(`EditorUi.VERSION="${version}"`))
		throw new Error(`${commit} is not draw.io ${version}`);
	const files = [...new Bun.Glob("**/*").scanSync({ cwd: app, dot: true })]
		.filter((path) => PACKED.some((kept) => path === kept || path.startsWith(`${kept}/`)))
		.sort();
	// One time for every entry: the zip then depends on the files alone.
	run(["find", app, "-exec", "touch", "-d", "2000-01-01T00:00:00Z", "{}", "+"], work);
	const zip = join(HERE, "editor.zip");
	rmSync(zip, { force: true });
	writeFileSync(join(work, "files"), files.join("\n"));
	run(["sh", "-c", `zip -q -X -9 "${zip}" -@ < "${join(work, "files")}"`], app);
	cpSync(join(work, "LICENSE"), join(HERE, "LICENSE"));
	console.log(`draw.io ${version}: ${files.length} files, ${statSync(zip).size} bytes`);
} finally {
	rmSync(work, { recursive: true, force: true });
}
