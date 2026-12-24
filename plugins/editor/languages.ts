// The files the Edit view opens, by extension, and the CodeMirror language each is coloured and indented by. Bundled
// whole: a plugin's page facet loads nothing later (no `import()`).

import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import { LanguageDescription, type LanguageSupport, StreamLanguage, type StreamParser } from "@codemirror/language";
import { c, cpp, csharp, java, kotlin } from "@codemirror/legacy-modes/mode/clike";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import type { Extension } from "@codemirror/state";

/** A language's extension, made when a file first needs it. */
type Language = () => Extension;

const stream =
	<T>(parser: StreamParser<T>): Language =>
	() =>
		StreamLanguage.define(parser);

const plain: Language = () => [];

/** The languages of Markdown's fenced code, by the names people give them. */
const FENCED = [
	fenced("javascript", ["js", "jsx", "mjs"], () => javascript({ jsx: true })),
	fenced("typescript", ["ts", "tsx"], () => javascript({ jsx: true, typescript: true })),
	fenced("python", ["py"], python),
	fenced("go", ["golang"], go),
	fenced("rust", ["rs"], rust),
	fenced("json", ["jsonc"], json),
	fenced("yaml", ["yml"], yaml),
	fenced("sql", [], () => sql()),
	fenced("css", [], css),
	fenced("html", [], () => html()),
];

function fenced(name: string, alias: readonly string[], make: () => LanguageSupport): LanguageDescription {
	return LanguageDescription.of({ name, alias: [...alias], load: async () => make() });
}

/** Every extension the Edit view opens (lower case, no dot), and its language. */
const LANGUAGES: Readonly<Record<string, Language>> = {
	js: () => javascript({ jsx: true }),
	jsx: () => javascript({ jsx: true }),
	mjs: () => javascript(),
	cjs: () => javascript(),
	ts: () => javascript({ typescript: true }),
	mts: () => javascript({ typescript: true }),
	cts: () => javascript({ typescript: true }),
	tsx: () => javascript({ jsx: true, typescript: true }),
	py: python,
	pyi: python,
	go: go,
	rs: rust,
	json: json,
	jsonc: json,
	json5: () => javascript(),
	yaml: yaml,
	yml: yaml,
	sql: () => sql(),
	html: () => html(),
	htm: () => html(),
	css: css,
	scss: css,
	less: css,
	md: () => markdown({ base: markdownLanguage, codeLanguages: FENCED }),
	markdown: () => markdown({ base: markdownLanguage, codeLanguages: FENCED }),
	mdx: () => markdown({ base: markdownLanguage, codeLanguages: FENCED }),
	xml: () => xml(),
	svg: () => xml(),
	sh: stream(shell),
	bash: stream(shell),
	zsh: stream(shell),
	ps1: stream(powerShell),
	toml: stream(toml),
	ini: stream(properties),
	cfg: stream(properties),
	conf: stream(properties),
	properties: stream(properties),
	env: stream(properties),
	c: stream(c),
	h: stream(cpp),
	cc: stream(cpp),
	cpp: stream(cpp),
	hpp: stream(cpp),
	cs: stream(csharp),
	java: stream(java),
	kt: stream(kotlin),
	swift: stream(swift),
	rb: stream(ruby),
	lua: stream(lua),
	diff: stream(diff),
	patch: stream(diff),
	txt: plain,
	text: plain,
	log: plain,
	csv: plain,
	tsv: plain,
};

/** The extensions of the files the Edit view opens. */
export const EDITED_EXTENSIONS: readonly string[] = Object.keys(LANGUAGES);

/** The language of file `name`, as an extension of the editor: none for plain text. */
export function languageOf(name: string): Extension {
	const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
	return Object.hasOwn(LANGUAGES, extension) ? LANGUAGES[extension]!() : [];
}
