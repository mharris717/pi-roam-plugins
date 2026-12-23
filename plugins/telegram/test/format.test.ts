import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BotApi, isToken, TelegramError } from "../bot-api.ts";
import { safeName } from "../files.ts";
import { chunksOf, filesIn, htmlOf } from "../format.ts";

describe("Markdown as Telegram's HTML", () => {
	it("keeps the marks Telegram has and turns the others into text", () => {
		assert.equal(htmlOf("## Done **now**"), "<b>Done now</b>");
		assert.equal(htmlOf("**a** *b* _c_ ~~d~~ __e__"), "<b>a</b> <i>b</i> <i>c</i> <s>d</s> <b>e</b>");
		assert.equal(htmlOf("- one\n  * two\n- [ ] three\n- [x] four"), "• one\n  • two\n☐ three\n☑ four");
		assert.equal(htmlOf("> a\n> **b**\nc"), "<blockquote>a\n<b>b</b></blockquote>\nc");
	});

	it("escapes everything written, and reads no mark inside code, a link or a name", () => {
		assert.equal(htmlOf("a < b && `<b>**x**</b>`"), "a &lt; b &amp;&amp; <code>&lt;b&gt;**x**&lt;/b&gt;</code>");
		assert.equal(htmlOf("snake_case_name 2*3*4 a__b__c"), "snake_case_name 2*3*4 a__b__c");
		assert.equal(
			htmlOf('[a_b_](https://x.test/?a=1&b="2")'),
			'<a href="https://x.test/?a=1&amp;b=&quot;2&quot;">a_b_</a>',
		);
		assert.equal(htmlOf("see [the plot](out/plot.png) [x](javascript:alert)"), "see the plot x");
	});

	it("draws fenced blocks with their language, an unclosed one too", () => {
		assert.equal(htmlOf("```ts\na<b\n```"), '<pre><code class="language-ts">a&lt;b</code></pre>');
		assert.equal(htmlOf("~~~\n**a**"), "<pre>**a**</pre>");
	});
});

describe("messages of Telegram's length", () => {
	it("cuts between lines and closes and reopens a block it cuts", () => {
		const code = Array.from({ length: 40 }, (_, line) => `line ${line}`);
		const chunks = chunksOf(["before", "```ts", ...code, "```", "after"].join("\n"), 120);
		assert.ok(chunks.length > 2);
		for (const chunk of chunks) {
			assert.ok(chunk.length <= 120, `${chunk.length}`);
			assert.equal((chunk.match(/```/g) ?? []).length % 2, 0, chunk);
		}
		const said = chunks.join("\n").split("\n");
		assert.deepEqual(
			said.filter((line) => line.startsWith("line")),
			code,
		);
		assert.equal(said.at(-1), "after");
	});

	it("cuts a long line at spaces, never inside a character, and answers no blank piece", () => {
		const long = "word ".repeat(100).trim();
		assert.equal(chunksOf(long, 60).join(" "), long);
		const faces = "😀".repeat(100);
		const chunks = chunksOf(faces, 61);
		assert.equal(chunks.join(""), faces);
		for (const chunk of chunks) assert.ok(chunk.isWellFormed());
		assert.deepEqual(chunksOf(" \n\n"), []);
	});
});

describe("files an answer links to", () => {
	it("finds paths, outside code, and no web address", () => {
		const text =
			"[a](out/a.png) ![b](</tmp/b c.png>) [c](https://x.test/c.png) `[d](d.png)` [e](src/e.ts:12) " +
			"[f](file:///srv/f%20g.pdf) [g](#part) [h](C:\\out\\h.png) [i](mailto:i@x.test)\n```\n[j](j.png)\n```";
		assert.deepEqual(filesIn(text), ["out/a.png", "/tmp/b c.png", "src/e.ts", "/srv/f g.pdf", "C:\\out\\h.png"]);
	});

	it("names a received file safely on any machine", () => {
		assert.equal(safeName("../../etc/passwd"), "_.._etc_passwd");
		assert.equal(safeName('a<b>:"c".txt'), "a_b_c_.txt");
		assert.equal(safeName("..."), "file");
		const long = safeName(`${"x".repeat(300)}.jpeg`);
		assert.equal(long.length, 120);
		assert.ok(long.endsWith(".jpeg"));
	});
});

describe("the Bot API", () => {
	const token = `99:${"s".repeat(35)}`;

	it("knows a token's shape", () => {
		assert.ok(isToken(`123456:${"a".repeat(35)}`));
		for (const bad of ["", "abc", "123456:short", `123456:${"a".repeat(35)}/../x`, `x:${"a".repeat(35)}`])
			assert.ok(!isToken(bad), bad);
	});

	it("never puts the token in an error, its cause or its stack", async () => {
		await assert.rejects(new BotApi(token, "http://127.0.0.1:1").getMe(), (error: unknown) => {
			assert.ok(error instanceof TelegramError);
			assert.equal(error.code, 0);
			assert.ok(error.passing);
			assert.ok(!`${error.stack}${String(error.cause)}${JSON.stringify(error)}`.includes(token));
			return true;
		});
	});
});
