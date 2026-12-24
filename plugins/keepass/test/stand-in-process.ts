// The stand-in as a program over stdio. Its database is named "Lab" as the HTTP one's is; it says what it was started
// with in the file its `--kdbx` names, for the test to read.

import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { type Message, resultOf } from "./stand-in-keepass-mcp.ts";

const args = process.argv.slice(2);
writeFileSync(args[args.indexOf("--kdbx") + 1]!, JSON.stringify({ args, env: process.env }));

for await (const line of createInterface({ input: process.stdin })) {
	const message = JSON.parse(line) as Message;
	if (message.id === undefined) continue;
	const answer =
		process.env.KEEPASS_PASSWORD === "wrong" && message.method === "tools/call"
			? {
					isError: true,
					content: [
						{ type: "text", text: "Vault authentication missing: supply KEEPASS_PASSWORD in stdio mode." },
					],
				}
			: resultOf(message);
	process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: answer })}\n`);
}
