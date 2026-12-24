// The document tools as an agent calls them: on a real server, in a session's worker, from code mode, on files of the
// machine the session works on.

import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { agentTool, BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { fauxAssistantMessage, fauxToolCall, OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	kindServer,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { OFFICE_SWITCHES, OfficeToolsKind } from "../contract.ts";
import { inspect } from "../extract.ts";
import { FILE_MAX } from "../formats.ts";
import { officePlugin } from "../plugin.ts";
import officeServer from "../server.ts";
import { PNG, paragraph, pdf, word, workbook } from "./fixtures.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/**
 * The plugin as a repository of its own, its dependencies in its `node_modules`: a plugin builds only with those inside
 * its repository, and this one's install puts them at its top, beside Pi Roam itself.
 */
async function repository(t: TestContext): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "office-test-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const modules = fileURLToPath(new URL("../../../node_modules/", import.meta.url));
	await cp(ROOT, root, { recursive: true, filter: (path) => !/[\\/](?:test|node_modules)$/.test(path) });
	// Those after the first five are their own dependencies.
	for (const name of [
		"fflate",
		"markdown-it",
		"numfmt",
		"pdfjs-serverless",
		"saxes",
		"entities",
		"linkify-it",
		"mdurl",
		"punycode.js",
		"uc.micro",
		"xmlchars",
	])
		await cp(join(modules, name), join(root, "node_modules", name), { recursive: true });
	return root;
}

it("gives agents tools that read and write documents where they work, and say why one can't be", async (t) => {
	const plugin = await repository(t);
	const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const machine = await server.host.root(async (ctx) => {
		const { thing } = await ctx.get(OneThing, { kind: ThisDevice.name });
		// This device's one thing implements the machine interface.
		return (await until(thing, (id) => id !== "", within("This device", ctx))) as MachineId;
	}, context);
	const harness = await testHarness(
		server,
		{ plugins: [plugin, builtInPlugin("environments")], location: { machine, folder: ids.folder(server.home) } },
		context,
	);
	t.after(() => harness.close(context));

	await writeFile(join(server.home, "notes.docx"), word(paragraph("Hello from Word")));
	await writeFile(join(server.home, "prices.pdf"), pdf(["1 0 0 1 72 700 Tm (Hello from PDF) Tj"]));
	await writeFile(
		join(server.home, "sums.xlsx"),
		workbook([{ name: "S", xml: '<sheetData><row r="1"><c r="A1"><f>6*7</f><v>42</v></c></row></sheetData>' }]),
	);
	await writeFile(join(server.home, "prices.csv"), "name,cost\nPen,2");
	await writeFile(join(server.home, "a dot.png"), PNG);
	await writeFile(join(server.home, "huge.docx"), "");
	await truncate(join(server.home, "huge.docx"), FILE_MAX + 1);

	const run = async (code: string) => {
		harness.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Done."),
		]);
		await harness.ask("Read it", context);
		const [last] = harness.results().slice(-1);
		assert.ok(last);
		return last.text;
	};
	const tool = (name: string, args: object) => `tools.rcarmo__office__doc__${name}(${JSON.stringify(args)})`;
	const said = (call: string) => run(`return await ${call}.then((value) => value, (error) => String(error.message))`);

	assert.match(await said(tool("read", { path: "notes.docx" })), /Hello from Word/);
	assert.match(await said(tool("read", { path: join(server.home, "prices.pdf") })), /Hello from PDF/);
	const cells = await said(tool("cells", { path: "sums.xlsx" }));
	assert.match(cells, /42/);
	assert.match(cells, /6\*7/);
	assert.match(await said(tool("inspect", { path: "sums.xlsx" })), /"?format"?:\s*"xlsx"/);
	assert.match(await said(tool("read", { path: "missing.docx" })), /missing\.docx can't be read/);
	assert.match(await said(tool("read", { path: "huge.docx" })), /too large/);
	assert.match(await said(tool("read", { path: "notes.docx", sheet: "S" })), /`sheet` is a workbook's/);
	assert.match(await said(tool("cells", { path: "prices.csv" })), /Pen/);

	const sheets = [
		{
			name: "Costs",
			rows: [
				["Item", "Cost"],
				["Pen", 2],
				["All", { formula: "SUM(B2:B2)" }],
			],
		},
	];
	assert.match(await said(tool("write_xlsx", { path: "out/costs.xlsx", sheets })), /A1:B3/);
	assert.match(await said(tool("cells", { path: "out/costs.xlsx" })), /SUM\(B2:B2\)/);
	const file = join(server.home, "report.docx");
	const markdown = "# Report\n\n![A dot](a%20dot.png) ![Web](https://example.com/x.png)";
	const wrote = await said(tool("write_docx", { path: "report.docx", markdown, title: "Report" }));
	assert.ok(wrote.includes(file));
	assert.match(wrote, /missing.*https:\/\/example\.com\/x\.png/s);
	const inspected = await inspect(new Uint8Array(await readFile(file)));
	assert.ok(inspected.format === "docx");
	assert.deepEqual([inspected.title, inspected.pictures, inspected.headings.length], ["Report", 1, 1]);

	assert.match(await said(tool("write_docx", { path: "report.docx", markdown: "new" })), /already there/);
	assert.match(await said(tool("read", { path: "report.docx" })), /# Report/);
	await said(tool("write_docx", { path: "report.docx", markdown: "new", overwrite: true }));
	assert.match(await said(tool("read", { path: "report.docx" })), /new/);
	assert.match(await said(tool("write_docx", { path: "report.pdf", markdown: "x" })), /must end in \.docx/);
	const wrong = [{ name: "a/b", rows: [] }];
	assert.match(await said(tool("write_xlsx", { path: "wrong.xlsx", sheets: wrong })), /no sheet name/);
	assert.deepEqual(harness.errors, []);
	assert.deepEqual(server.errors, []);
});

it("takes each tool from the agents with its own switch, and only that one", async (t) => {
	const root = await repository(t);
	const k = await kindServer({ name: officePlugin.name, root, server: officeServer }, OfficeToolsKind, context);
	t.after(() => k.close());
	const named = (tool: string) => agentTool(OfficeToolsKind.name, tool);
	const given = async (disabled: string[]) => {
		// A place holds one thing of the kind: each case has a session of its own.
		const session = ids.session(`s-${disabled.join()}`);
		const workspace = await k.workspace(session);
		const tools = await k.thingIn(workspace, "Office", { disabled });
		return k.giving({ session, workspace }, [tools], async (part) => {
			const names = (part.tools ?? []).map((tool) => tool.name);
			return OFFICE_SWITCHES.filter((tool) => names.includes(named(tool)));
		});
	};
	assert.deepEqual(await given([]), [...OFFICE_SWITCHES]);
	for (const off of OFFICE_SWITCHES)
		assert.deepEqual(
			await given([off]),
			OFFICE_SWITCHES.filter((tool) => tool !== off),
		);
});
