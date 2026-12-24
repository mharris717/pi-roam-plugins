// The ast-grep the tests run: the dev dependency's program for this system, put first on PATH.
import { createRequire } from "node:module";
import { delimiter, dirname } from "node:path";

const require = createRequire(import.meta.url);

/** The folder of ast-grep's program for this system (its package's install script, which CI skips, only links it). */
export function astGrepFolder(): string {
	const libc = process.platform === "linux" ? "-gnu" : process.platform === "win32" ? "-msvc" : "";
	return dirname(require.resolve(`@ast-grep/cli-${process.platform}-${process.arch}${libc}/package.json`));
}

/** Puts it first on this process's PATH, which every environment started from here inherits. */
export function withAstGrep(): void {
	process.env.PATH = `${astGrepFolder()}${delimiter}${process.env.PATH ?? ""}`;
}
