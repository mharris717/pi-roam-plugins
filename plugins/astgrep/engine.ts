// Running ast-grep where a conversation works: the program found on the machine's PATH, run directly (no shell), and its
// stream of JSON matches read line by line into a bounded answer. Everything is counted; only the answer is cut.

import { BACKGROUND_CONTEXT, type Context, invalid, withCancel } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

/** How long asking for the version, a search, scan or preview, and writing a rewrite may take, in seconds as `exec` counts. */
const VERSION_TIMEOUT = 10;
const READ_TIMEOUT = 60;
const WRITE_TIMEOUT = 180;

/** The most matches read before a run is stopped and refused as too broad. */
export const MAX_MATCHES = 50_000;

/** The most characters of all shown matches together, and of one text among them. */
const MAX_SHOWN_CHARS = 60_000;
const MAX_TEXT_CHARS = 2_000;

/** The most files an answer names (all are counted). */
const MAX_FILES = 200;

/** The longest JSON line parsed: a match of a huge node past it is counted, not shown. */
const MAX_LINE_CHARS = 8 * 1024 * 1024;

/** The stderr kept for warnings and errors, and the most warnings answered. */
const MAX_STDERR_CHARS = 16 * 1024;
const MAX_WARNINGS = 10;

/** One text captured by a metavariable of the pattern (`$NAME`, `$$$NAME`). */
export type Capture = { readonly name: string; readonly text: string };

/** One match as shown: 1-based lines and columns, texts cut at a bound. */
export type Match = {
	readonly file: string;
	readonly line: number;
	readonly column: number;
	readonly endLine: number;
	readonly endColumn: number;
	readonly text: string;
	/** The match's whole lines, with the lines around it that `--context` asked for. */
	readonly lines: string;
	readonly captures: readonly Capture[];
	readonly rule?: { readonly id: string; readonly severity: string; readonly message: string; readonly note: string };
	/** The code a rewrite replaces and what it puts there; none for a rule without a fix. */
	readonly edit?: { readonly before: string; readonly after: string };
};

/** What a run found: the matches shown, and the counts of all of them. */
export type Found = {
	readonly matches: readonly Match[];
	readonly total: number;
	readonly fileCount: number;
	readonly files: readonly { readonly file: string; readonly count: number }[];
	/** Matches per rule (a scan's). */
	readonly rules: readonly { readonly rule: string; readonly severity: string; readonly count: number }[];
	/** Replacements that would be written: a match inside an earlier one's replacement is not. */
	readonly changes: number;
	readonly changedFiles: readonly { readonly file: string; readonly count: number }[];
	readonly changedFileCount: number;
	/** The files read, matching or not; undefined when this ast-grep doesn't say. */
	readonly scannedFiles: number | undefined;
	/** Whether matches or files were left out of the answer. */
	readonly truncated: boolean;
	readonly warnings: readonly string[];
	/** The warnings about the pattern or the rules, which nothing should be written on. */
	readonly doubts: readonly string[];
};

/** The parts of ast-grep's JSON match read here (0-based positions, offsets in UTF-8 bytes). */
type RawNode = {
	readonly text: string;
	readonly range: {
		readonly byteOffset: { readonly start: number; readonly end: number };
		readonly start: { readonly line: number; readonly column: number };
		readonly end: { readonly line: number; readonly column: number };
	};
};
type RawMatch = RawNode & {
	readonly file: string;
	readonly lines: string;
	readonly charCount?: { readonly leading: number };
	readonly replacement?: string;
	readonly replacementOffsets?: { readonly start: number; readonly end: number };
	readonly metaVariables?: {
		readonly single?: Readonly<Record<string, RawNode>>;
		readonly multi?: Readonly<Record<string, readonly RawNode[]>>;
	};
	readonly ruleId?: string;
	readonly severity?: string;
	readonly message?: string;
	readonly note?: string | null;
};

/** The names ast-grep installs under; `sg` is also shadow-utils' group command, so each is asked what it is. */
const PROGRAMS = ["ast-grep", "sg"] as const;

/** The oldest ast-grep with every option used here (`--inspect` came last). */
const OLDEST = [0, 30] as const;

/** Where Homebrew and others install for everyone; a list of its own so that tests can leave this machine's out. */
export const SHARED_FOLDERS = ["/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin"];

/**
 * Prints where else ast-grep may be, a path per line: the folders its installers use (the shared ones as arguments), then what the person's login shell
 * finds (last: a profile can be slow). Pi's helper on a remote machine has only the plain SSH PATH, without what a
 * profile adds.
 */
const ELSEWHERE = `for file in "$HOME/.cargo/bin/ast-grep" "$HOME/.local/bin/ast-grep" "$HOME/bin/ast-grep" \\
	"$@" "$HOME"/.nvm/versions/node/*/bin/ast-grep; do
	[ -x "$file" ] && echo "$file"
done
"\${SHELL:-/bin/sh}" -lc 'command -v ast-grep' </dev/null 2>/dev/null
exit 0`;

/** The program found per machine (every call has its own environment, whose id is the machine's), so it is asked once. */
const programs = new Map<string, string>();

/** ast-grep's program on `env`'s machine; refused with how to install or update it when there is none that will do. */
async function program(env: ExecutionEnv, context: Context): Promise<string> {
	const known = programs.get(env.id);
	if (known !== undefined) return known;
	let old: string | undefined;
	const usable = async (name: string) => {
		const version = /^ast-grep ((\d+)\.(\d+)\S*)/.exec(await asked(env, [name, "--version"], context));
		if (version === null) return false;
		const [major, minor] = [Number(version[2]), Number(version[3])];
		if (major > OLDEST[0] || (major === OLDEST[0] && minor >= OLDEST[1])) return true;
		old ??= version[1];
		return false;
	};
	for (const name of PROGRAMS) {
		if (!(await usable(name))) continue;
		// `sg` is asked every time: another program of that name may take its place.
		if (name === "ast-grep") programs.set(env.id, name);
		return name;
	}
	const shared = SHARED_FOLDERS.map((folder) => `${folder}/ast-grep`);
	const printed = await asked(env, ["sh", "-c", ELSEWHERE, "sh", ...shared], context);
	const elsewhere = printed.split("\n").map((line) => line.trim());
	// A profile may print more than the path.
	for (const path of new Set(elsewhere.filter((line) => /^\/.*\/ast-grep$/.test(line)))) {
		if (!(await usable(path))) continue;
		programs.set(env.id, path);
		return path;
	}
	throw invalid(
		"args",
		old === undefined
			? "astgrep: ast-grep is not installed on this machine, or not where Pi looks: its PATH, a login shell's and " +
					"the usual install folders. Install it there with one of `npm install --global @ast-grep/cli`, " +
					"`brew install ast-grep`, `cargo install ast-grep --locked` or `pip install ast-grep-cli`, then try again"
			: `astgrep: this machine's ast-grep is ${old}; update it to ${OLDEST.join(".")} or newer, then try again`,
	);
}

/** What a short command prints on stdout, also when it takes too long; nothing when it isn't there or fails. */
async function asked(env: ExecutionEnv, command: string[], context: Context): Promise<string> {
	let output = "";
	const result = await env.exec(
		command,
		{
			timeout: VERSION_TIMEOUT,
			// Only stdout: `sg` says on stderr first that it is deprecated.
			onOutput: (text, _context, { stream }) => {
				if (stream === "stdout" && output.length < 10_000) output += text;
			},
		},
		context,
	);
	context.abortSignal?.throwIfAborted();
	return (result.ok ? result.value.exitCode === 0 : result.error.code === "timeout") ? output : "";
}

type Output = {
	readonly exitCode: number;
	readonly stderr: string;
	readonly stopped: boolean;
	readonly scannedFiles?: number;
};

/** Runs ast-grep with `args` in the conversation's folder, its stdout given to `onStdout` until that answers false. */
async function run(
	env: ExecutionEnv,
	args: readonly string[],
	timeout: number,
	onStdout: (text: string) => boolean,
	context: Context,
	again = false,
): Promise<Output> {
	const name = await program(env, context);
	const running = withCancel(context);
	let stderr = "";
	let stopped = false;
	const result = await env.exec(
		[name, ...args],
		{
			cwd: env.cwd,
			timeout,
			env: { NO_COLOR: "1" },
			onOutput: (text, _context, info) => {
				if (info.stream === "stderr") {
					if (stderr.length < MAX_STDERR_CHARS) stderr += text;
				} else if (!stopped && !onStdout(text)) {
					stopped = true;
					running.cancel(new Error("astgrep: match bound reached"));
				}
			},
		},
		running.context,
	);
	context.abortSignal?.throwIfAborted();
	if (stopped) return { exitCode: 0, stderr, stopped };
	const scanned = /scannedFileCount=(\d+)/.exec(stderr)?.[1];
	// What `--inspect` adds is read here and is no part of any message.
	stderr = stderr.replace(/^sg: .*\n?/gm, "");
	if (result.ok) {
		return {
			exitCode: result.value.exitCode,
			stderr,
			stopped,
			...(scanned === undefined ? {} : { scannedFiles: Number(scanned) }),
		};
	}
	// Uninstalled or replaced since it was found: look once more.
	if (result.error.code === "spawn_error" && programs.get(env.id) === name && !again) {
		programs.delete(env.id);
		return run(env, args, timeout, onStdout, context, true);
	}
	throw invalid(
		"args",
		result.error.code === "timeout"
			? `astgrep: ast-grep took longer than ${timeout} seconds; narrow \`paths\` or \`globs\``
			: `astgrep: ${result.error.message}`,
	);
}

/** Runs `args` (a `run` or `scan` without its output options) and reads its matches, showing at most `limit`. */
export async function find(env: ExecutionEnv, command: Command, limit: number, context: Context): Promise<Found> {
	const reader = new MatchReader(limit);
	const args = [command.verb, ...command.options, "--json=stream", "--inspect=summary", "--", ...command.paths];
	const output = await run(env, args, READ_TIMEOUT, (text) => reader.push(text), context);
	if (output.stopped) {
		throw invalid("args", `astgrep: more than ${MAX_MATCHES} matches; narrow the pattern, \`paths\` or \`globs\``);
	}
	reader.end();
	const { errors, warnings, doubts } = judged(output, command.verb);
	// ast-grep goes on past a path it can't read: with other files read that is a warning, alone it is the failure.
	if (errors.length > 0 && reader.total === 0 && !output.scannedFiles)
		throw invalid("args", `astgrep: ${errors.join("; ")}`);
	return reader.answer([...errors, ...warnings], doubts, output.scannedFiles);
}

/** The longest syntax tree answered. */
const MAX_TREE_CHARS = 12_000;

/** What a snippet's syntax tree is, and what a command finds in it. */
export type Inspected = {
	readonly tree: string;
	readonly treeCut: boolean;
	/** How ast-grep reads the pattern, given one. */
	readonly pattern: string | undefined;
	readonly found: Found | undefined;
};

/**
 * Reads `code` as `language`: its syntax tree, how a pattern is read, and what `command` (its paths left out) matches in
 * it. The code is a temporary file on the machine for as long as this runs, named for its language: ast-grep reads no
 * file whose name belongs to another.
 */
export async function inspect(
	env: ExecutionEnv,
	{ code, language, pattern, command }: Snippet,
	limit: number,
	context: Context,
): Promise<Inspected> {
	const made = await env.createTempFile({ prefix: "astgrep-", suffix: `.${extension(language)}` }, context);
	if (!made.ok) throw invalid("args", `astgrep: ${made.error.message}`);
	const paths = [made.value];
	try {
		const written = await env.writeFile(made.value, code, context);
		if (!written.ok) throw invalid("args", `astgrep: ${written.error.message}`);
		const tree = await debugged(env, "ast", [`--lang=${language}`, `--pattern=${code}`], paths, context);
		const read = pattern === undefined ? undefined : await debugged(env, "pattern", pattern, paths, context);
		const found = command === undefined ? undefined : await find(env, { ...command, paths }, limit, context);
		return { tree: tree.text, treeCut: tree.cut, pattern: read?.text, found };
	} finally {
		// Also after a stop, whose context would refuse to clean up.
		await env.remove(made.value, { force: true }, BACKGROUND_CONTEXT);
	}
}

/** Code to look at: its language, the options of a pattern to explain, and a command to try on it. */
export type Snippet = {
	readonly code: string;
	readonly language: string;
	readonly pattern?: readonly string[];
	readonly command?: Omit<Command, "paths">;
};

/** ast-grep's own print of a query (`Debug AST:`, then a node per line), with 1-based places as in matches. */
async function debugged(
	env: ExecutionEnv,
	format: "ast" | "pattern",
	options: readonly string[],
	paths: readonly string[],
	context: Context,
): Promise<{ readonly text: string; readonly cut: boolean }> {
	const args = ["run", ...options, `--debug-query=${format}`, "--json=stream", "--", ...paths];
	const { stderr } = await run(env, args, READ_TIMEOUT, () => true, context);
	// The query is printed first, whatever comes of matching it: code with several statements is no pattern.
	const printed = /^Debug \w+:\r?\n/m.exec(stderr);
	if (printed === null) throw invalid("args", `astgrep: ${stderr.trim().slice(0, 2_000)}`);
	const body = stderr.slice(printed.index + printed[0].length);
	const end = body.search(/\r?\n\r?\n/);
	const whole = end === -1 ? body : body.slice(0, end);
	const cutAt = whole.length > MAX_TREE_CHARS ? whole.lastIndexOf("\n", MAX_TREE_CHARS) : whole.length;
	const text = whole
		.slice(0, cutAt)
		.trimEnd()
		.replace(
			/\((\d+),(\d+)\)-\((\d+),(\d+)\)$/gm,
			(_all, ...at: string[]) => `${one(at[0])}:${one(at[1])}-${one(at[2])}:${one(at[3])}`,
		);
	return { text, cut: cutAt < whole.length };
}

/** A 0-based number of ast-grep's, 1-based. */
function one(number: string | undefined): number {
	return Number(number) + 1;
}

/** File name endings of the languages whose name or alias is none. */
const EXTENSIONS: Readonly<Record<string, string>> = {
	bash: "sh",
	csharp: "cs",
	"c++": "cpp",
	elixir: "ex",
	golang: "go",
	haskell: "hs",
	javascript: "js",
	kotlin: "kt",
	markdown: "md",
	python: "py",
	ruby: "rb",
	rust: "rs",
	solidity: "sol",
	typescript: "ts",
};

function extension(language: string): string {
	const name = language.toLowerCase();
	// Any other name is refused by ast-grep; it is only kept from being a path here.
	return EXTENSIONS[name] ?? name.replace(/[^a-z0-9]/g, "");
}

/** What a write did: how many replacements ast-grep says it made, undefined when it doesn't say. */
export async function applyRewrite(env: ExecutionEnv, command: Command, context: Context): Promise<number | undefined> {
	let stdout = "";
	const args = [command.verb, ...command.options, "--update-all", "--", ...command.paths];
	let output: Output;
	try {
		output = await run(
			env,
			args,
			WRITE_TIMEOUT,
			(text) => {
				// "Applied N changes" is its last line: only the end is kept.
				stdout = (stdout + text).slice(-1_000);
				return true;
			},
			context,
		);
		judged(output, command.verb);
	} catch (error) {
		// A person's stop stays a stop.
		context.abortSignal?.throwIfAborted();
		throw invalid(
			"args",
			`${messageOf(error)}. The rewrite did not finish: some files may already be changed, so look at them ` +
				"(such as with `git diff`) before trying again",
		);
	}
	const applied = /Applied (\d+) changes?/.exec(`${stdout}\n${output.stderr}`)?.[1];
	return applied === undefined ? undefined : Number(applied);
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** An ast-grep command: its verb, its options (each value joined to its flag), and the paths it reads. */
export type Command = {
	readonly verb: "run" | "scan";
	readonly options: readonly string[];
	readonly paths: readonly string[];
};

/**
 * What a finished command's exit code and stderr say: refused in its own words when it failed (any code past 1: a rule,
 * language or configuration it can't read); else the paths it couldn't read, its warnings, and
 * those of them that put the pattern or the rules in doubt. Code 1 is no failure: a
 * `run` without a match, a `scan` that found an error-level problem.
 */
function judged(
	{ exitCode, stderr }: Output,
	verb: Command["verb"],
): { readonly errors: string[]; readonly warnings: string[]; readonly doubts: string[] } {
	const text = stderr.trim();
	const lines = text.split("\n").map((line) => line.trim());
	const succeeded = verb === "scan" && text.includes("Scan succeeded");
	const errors = lines.filter((line) => line.startsWith("ERROR: ")).map((line) => line.slice("ERROR: ".length));
	if (exitCode > 1 || (exitCode === 1 && !succeeded && errors.length === 0 && /^error/im.test(text))) {
		throw invalid("args", `astgrep: ${text === "" ? `ast-grep exited with ${exitCode}` : text.slice(0, 2_000)}`);
	}
	const warnings = lines
		// Which of its two names it was called by is no matter of the pattern's.
		.filter((line) => /^warning: /i.test(line) && !line.includes("`sg` is deprecated"))
		.map((line) => line.replace(/^warning: /i, ""));
	// A project's own parser libraries are left alone (they are native code); its other files are read as ever.
	const doubts = warnings.filter((line) => !line.startsWith("custom languages are ignored"));
	return {
		errors: errors.slice(0, MAX_WARNINGS),
		warnings: warnings.slice(0, MAX_WARNINGS),
		doubts: doubts.slice(0, MAX_WARNINGS),
	};
}

/** Reads ast-grep's JSON lines as they come: counts every match, keeps the first `limit` within the answer's budget. */
class MatchReader {
	readonly #limit: number;
	readonly #shown: Match[] = [];
	readonly #files = new Map<string, number>();
	readonly #rules = new Map<string, { severity: string; count: number }>();
	readonly #edits = new Map<string, (readonly [start: number, end: number])[]>();
	#rest = "";
	#skipping = false;
	#unread = 0;
	#chars = 0;
	#full = false;
	total = 0;

	constructor(limit: number) {
		this.#limit = limit;
	}

	/** Takes the next piece of output; answers false once there are too many matches to go on. */
	push(text: string): boolean {
		let from = 0;
		for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", from)) {
			this.#extend(text.slice(from, at));
			this.#line();
			from = at + 1;
		}
		this.#extend(text.slice(from));
		return this.total <= MAX_MATCHES;
	}

	/** Reads a last line without its newline. */
	end(): void {
		this.#line();
	}

	#extend(text: string): void {
		if (this.#skipping) return;
		if (this.#rest.length + text.length > MAX_LINE_CHARS) {
			this.#skipping = true;
			this.#rest = "";
		} else this.#rest += text;
	}

	#line(): void {
		const line = this.#rest;
		const skipped = this.#skipping;
		this.#rest = "";
		this.#skipping = false;
		if (skipped) {
			this.total++;
			this.#unread++;
			return;
		}
		if (line.trim() === "") return;
		let raw: RawMatch;
		try {
			raw = JSON.parse(line) as RawMatch;
		} catch {
			throw invalid("args", "astgrep: this machine's ast-grep answered no JSON matches; update ast-grep there");
		}
		this.#take(raw);
	}

	#take(raw: RawMatch): void {
		this.total++;
		this.#files.set(raw.file, (this.#files.get(raw.file) ?? 0) + 1);
		if (raw.ruleId !== undefined) {
			const rule = this.#rules.get(raw.ruleId) ?? { severity: raw.severity ?? "", count: 0 };
			rule.count++;
			this.#rules.set(raw.ruleId, rule);
		}
		if (raw.replacement !== undefined) {
			const { start, end } = raw.replacementOffsets ?? raw.range.byteOffset;
			const edits = this.#edits.get(raw.file) ?? [];
			edits.push([start, end]);
			this.#edits.set(raw.file, edits);
		}
		if (this.#full) return;
		const match = shown(raw);
		const size = JSON.stringify(match).length;
		if (this.#shown.length >= this.#limit || this.#chars + size > MAX_SHOWN_CHARS) {
			this.#full = true;
			return;
		}
		this.#chars += size;
		this.#shown.push(match);
	}

	answer(warnings: readonly string[], doubts: readonly string[], scannedFiles: number | undefined): Found {
		const changed = new Map<string, number>();
		for (const [file, edits] of this.#edits) changed.set(file, written(edits));
		const files = counted(this.#files);
		const changedFiles = counted(changed);
		return {
			// Files are searched in parallel: their order says nothing, so the answer has its own.
			matches: this.#shown.sort((a, b) => compare(a.file, b.file) || a.line - b.line || a.column - b.column),
			total: this.total,
			files: files.slice(0, MAX_FILES),
			fileCount: files.length,
			rules: [...this.#rules]
				.map(([rule, { severity, count }]) => ({ rule, severity, count }))
				.sort((a, b) => compare(a.rule, b.rule)),
			changes: changedFiles.reduce((sum, { count }) => sum + count, 0),
			changedFiles: changedFiles.slice(0, MAX_FILES),
			changedFileCount: changedFiles.length,
			scannedFiles,
			doubts,
			truncated: this.#full || this.#unread > 0 || files.length > MAX_FILES,
			warnings:
				this.#unread === 0
					? warnings
					: [...warnings, `${this.#unread} matches are too large to show or list by file`],
		};
	}
}

/** Files with their counts, by name. */
function counted(files: ReadonlyMap<string, number>): { readonly file: string; readonly count: number }[] {
	return [...files].map(([file, count]) => ({ file, count })).sort((a, b) => compare(a.file, b.file));
}

function compare(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** How many of a file's edits ast-grep writes: in order, each that starts at or after the end of the last written. */
function written(edits: readonly (readonly [start: number, end: number])[]): number {
	let count = 0;
	let end = 0;
	for (const [from, to] of [...edits].sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
		if (from < end) continue;
		count++;
		end = to;
	}
	return count;
}

function shown(raw: RawMatch): Match {
	const { start, end } = raw.range;
	return {
		file: raw.file,
		line: start.line + 1,
		column: start.column + 1,
		endLine: end.line + 1,
		endColumn: end.column + 1,
		text: cut(raw.text),
		lines: cut(raw.lines),
		captures: captures(raw),
		...(raw.ruleId === undefined
			? {}
			: {
					rule: {
						id: raw.ruleId,
						severity: raw.severity ?? "",
						message: cut(raw.message ?? ""),
						note: cut(raw.note ?? ""),
					},
				}),
		...(raw.replacement === undefined ? {} : { edit: { before: cut(replaced(raw)), after: cut(raw.replacement) } }),
	};
}

/** The code a replacement takes the place of: the match, or more of its lines when the fix expands past it. */
function replaced(raw: RawMatch): string {
	const { start, end } = raw.range.byteOffset;
	const to = raw.replacementOffsets;
	if (to === undefined || (to.start === start && to.end === end)) return raw.text;
	const leading = Buffer.byteLength([...raw.lines].slice(0, raw.charCount?.leading ?? 0).join(""));
	const lines = Buffer.from(raw.lines);
	const from = to.start - (start - leading);
	const until = to.end - (start - leading);
	return from < 0 || until > lines.length ? raw.text : lines.subarray(from, until).toString();
}

/** The pattern's metavariables; a `$$$NAME` list is the source from its first node to its last. */
function captures(raw: RawMatch): Capture[] {
	const { single = {}, multi = {} } = raw.metaVariables ?? {};
	const text = Buffer.from(raw.text);
	const origin = raw.range.byteOffset.start;
	return [
		...Object.entries(single).map(([name, node]) => ({ name, text: cut(node.text) })),
		// A rule's relations add their nodes as `secondary`, outside the match; the pattern's own names are capitals.
		...Object.entries(multi).flatMap(([name, nodes]) => {
			if (!/^[A-Z_]/.test(name)) return [];
			const first = nodes[0];
			const last = nodes.at(-1);
			if (first === undefined || last === undefined) return { name, text: "" };
			if (first.range.byteOffset.start < origin || last.range.byteOffset.end > raw.range.byteOffset.end) {
				return { name, text: cut(nodes.map((node) => node.text).join("")) };
			}
			const list = text.subarray(first.range.byteOffset.start - origin, last.range.byteOffset.end - origin);
			return { name, text: cut(list.toString()) };
		}),
	];
}

function cut(text: string): string {
	return text.length <= MAX_TEXT_CHARS ? text : `${text.slice(0, MAX_TEXT_CHARS)}… (cut)`;
}
