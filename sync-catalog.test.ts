import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertPureCommonMark, generateCatalog } from "./scripts/sync-catalog.ts";

describe("sync-catalog", () => {
	test("generates deterministic catalog metadata for valid plugins", async () => {
		const root = await mkdtemp(join(tmpdir(), "piroam-cat-"));
		try {
			await mkdir(join(root, "plugins", "alpha"), { recursive: true });
			await writeFile(join(root, "package.json"), JSON.stringify({ name: "test", private: true }));
			await writeFile(
				join(root, "plugins", "alpha", "plugin.json"),
				JSON.stringify({
					name: "rcarmo.alpha",
					version: "0.2.0",
					title: "Alpha Tool",
					description: "Alpha plugin description.",
					icon: "bolt",
					default: "off",
					requires: ["pi.harness"],
				}),
			);
			await writeFile(
				join(root, "plugins", "alpha", "package.json"),
				JSON.stringify({
					name: "@rcarmo/pi-roam-plugin-alpha",
					version: "0.2.0",
					peerDependencies: { "@earendil-works/pi-roam": "^1.10.0" },
					roam: {
						owner: "rcarmo",
						contributors: ["rcarmo", "octocat"],
						tags: ["tools", "alpha"],
					},
				}),
			);
			await writeFile(join(root, "plugins", "alpha", "README.md"), "# Alpha Tool\n\nBody.\n");
			await writeFile(join(root, "plugins", "alpha", "CHANGELOG.md"), "## [0.2.0]\n\n- Initial.\n");
			await writeFile(join(root, "plugins", "alpha", "icon.svg"), "<svg></svg>\n");
			await writeFile(join(root, "plugins", "alpha", "server.ts"), "export default {};\n");

			const catalog = await generateCatalog(root);
			expect(catalog.version).toBe(1);
			expect(catalog.plugins).toHaveLength(1);
			expect(catalog.plugins[0]?.pluginName).toBe("rcarmo.alpha");
			expect(catalog.plugins[0]?.iconSvg).toBe("plugins/alpha/icon.svg");
			expect(catalog.plugins[0]?.facets).toEqual(["server"]);
			expect(catalog.plugins[0]?.tags).toEqual(["alpha", "tools"]);
			expect(catalog.plugins[0]?.owner).toEqual({ login: "rcarmo", url: "https://github.com/rcarmo" });
			expect(catalog.plugins[0]?.contributors).toEqual([{ login: "octocat", url: "https://github.com/octocat" }]);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("rejects forbidden host packages in runtime dependencies", async () => {
		const root = await mkdtemp(join(tmpdir(), "piroam-cat-bad-"));
		try {
			await mkdir(join(root, "plugins", "bad"), { recursive: true });
			await writeFile(join(root, "package.json"), JSON.stringify({ name: "test", private: true }));
			await writeFile(
				join(root, "plugins", "bad", "plugin.json"),
				JSON.stringify({
					name: "rcarmo.bad",
					version: "0.1.0",
					title: "Bad",
					description: "Bad.",
					default: "off",
				}),
			);
			await writeFile(
				join(root, "plugins", "bad", "package.json"),
				JSON.stringify({
					name: "@rcarmo/bad",
					version: "0.1.0",
					dependencies: { react: "19.3.0" },
					peerDependencies: { "@earendil-works/pi-roam": "^1.10.0" },
				}),
			);
			await writeFile(join(root, "plugins", "bad", "README.md"), "# Bad\n");
			await writeFile(join(root, "plugins", "bad", "CHANGELOG.md"), "## [0.1.0]\n");
			await writeFile(join(root, "plugins", "bad", "server.ts"), "export default {};\n");

			await expect(generateCatalog(root)).rejects.toThrow(/host package "react"/);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	test("rejects raw HTML in plugin READMEs while allowing HTML inside code spans/fences", () => {
		expect(() => assertPureCommonMark("# Sample counter\n\nUse `<picture>` in HTML.\n\n```html\n<img src=\"x\"/>\n```\n", "ok.md")).not.toThrow();
		expect(() => assertPureCommonMark("# Sample counter\n\n<picture><img src=\"./icon.svg\"/></picture>\n", "bad.md")).toThrow(/raw HTML/);
	});

	test("enforces rcarmo.<slug> single-word plugin namespacing", async () => {
		const root = await mkdtemp(join(tmpdir(), "piroam-cat-ns-"));
		try {
			await mkdir(join(root, "plugins", "alpha"), { recursive: true });
			await writeFile(join(root, "package.json"), JSON.stringify({ name: "test", private: true }));
			await writeFile(
				join(root, "plugins", "alpha", "plugin.json"),
				JSON.stringify({
					name: "other.alpha",
					version: "0.1.0",
					title: "Alpha",
					description: "Alpha.",
					default: "off",
				}),
			);
			await writeFile(
				join(root, "plugins", "alpha", "package.json"),
				JSON.stringify({
					name: "@rcarmo/alpha",
					version: "0.1.0",
					peerDependencies: { "@earendil-works/pi-roam": "^1.10.0" },
				}),
			);
			await writeFile(join(root, "plugins", "alpha", "README.md"), "# Alpha\n");
			await writeFile(join(root, "plugins", "alpha", "CHANGELOG.md"), "## [0.1.0]\n");
			await writeFile(join(root, "plugins", "alpha", "server.ts"), "export default {};\n");

			await expect(generateCatalog(root)).rejects.toThrow(/must equal "rcarmo\.alpha"/);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});
