// The plugin as an install leaves it: a folder of its own with its dependencies in its own `node_modules`. This
// repository keeps every plugin's dependencies at its top, where a Pi refuses a plugin loaded alone to reach.

import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));

/** Copies the plugin and its dependencies to a new folder; `remove` deletes it. */
export async function installed(): Promise<{ readonly root: string; remove(): Promise<void> }> {
	const top = await mkdtemp(join(tmpdir(), "mail-plugin-"));
	const root = join(top, "mail");
	const skipped = [join(PLUGIN, "test"), join(PLUGIN, "node_modules")];
	await cp(PLUGIN, root, { recursive: true, filter: (path) => !skipped.includes(path) });
	const { dependencies } = JSON.parse(await readFile(join(PLUGIN, "package.json"), "utf8")) as {
		readonly dependencies: Record<string, string>;
	};
	const { resolve } = createRequire(import.meta.url);
	for (const name of Object.keys(dependencies)) {
		const within = `${sep}node_modules${sep}${name}${sep}`;
		const entry = resolve(name);
		const from = entry.slice(0, entry.lastIndexOf(within) + within.length);
		await cp(from, join(root, "node_modules", name), { recursive: true });
	}
	return { root, remove: () => rm(top, { recursive: true, force: true }) };
}
