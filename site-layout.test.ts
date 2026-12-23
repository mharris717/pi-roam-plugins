import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir);
const DOCS = join(ROOT, "docs");

function collectTextFiles(dir: string, acc: string[] = []): string[] {
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		const st = statSync(full);
		if (st.isDirectory()) collectTextFiles(full, acc);
		else if (/\.(html|css|json|svg)$/i.test(entry)) acc.push(full);
	}
	return acc;
}

describe("static catalog site layout & copy hygiene", () => {
	test("builds ./docs with centered prose, symmetric media/grid breakouts, and full-bleed header/footer", () => {
		if (!existsSync(join(DOCS, "assets", "style.css"))) {
			const proc = Bun.spawnSync(["bun", "build.ts"], { cwd: ROOT });
			expect(proc.exitCode).toBe(0);
		}

		const css = readFileSync(join(DOCS, "assets", "style.css"), "utf8");
		expect(css).toContain("--col-prose: 42rem;");
		expect(css).toContain("--col-media: 56rem;");
		expect(css).toContain("--col-wide: 68rem;");
		expect(css).toMatch(/\.topbar\s*\{[^}]*width:\s*100%/);
		expect(css).toMatch(/\.site-footer\s*\{[^}]*width:\s*100%/);
		expect(css).toMatch(/\.col-prose\s*\{[^}]*margin-inline:\s*auto/);
		expect(css).toMatch(/\.col-wide\s*\{[^}]*margin-inline:\s*auto/);
		expect(css).toContain(".prose > .table-wrap");
		expect(css).toContain(".prose > p:has(> a:only-child > img:only-child)");

		const indexHtml = readFileSync(join(DOCS, "index.html"), "utf8");
		expect(indexHtml).toContain('<header class="topbar">');
		expect(indexHtml).toContain('<section class="hero col-prose">');
		expect(indexHtml).toContain('<div class="toolbar col-wide">');
		expect(indexHtml).toContain('<footer class="site-footer">');

		const themesHtml = readFileSync(join(DOCS, "plugins", "themes", "index.html"), "utf8");
		expect(themesHtml).toContain('<section class="hero col-prose">');
		expect(themesHtml).toContain('<article class="prose"');
		expect(themesHtml).toContain('src="../../assets/screenshots/themes-dialog.png"');
	});

	test("keeps user-facing docs free of Kintsugi and PiClaw inside-baseball references", () => {
		const files = collectTextFiles(DOCS);
		expect(files.length).toBeGreaterThan(10);
		for (const file of files) {
			const content = readFileSync(file, "utf8");
			expect(content).not.toMatch(/kintsugi|piclaw/i);
		}
		const rootReadme = readFileSync(join(ROOT, "README.md"), "utf8");
		expect(rootReadme).not.toMatch(/kintsugi|piclaw/i);
	});
});
