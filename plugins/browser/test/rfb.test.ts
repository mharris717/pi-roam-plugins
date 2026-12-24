import assert from "node:assert/strict";
import { it } from "node:test";
import { Bytes, DisplayError, signInToDisplay, ViewerMessages, vncAnswer } from "../rfb.ts";

/** Signs in to a display that says `says`, with `password`; what was sent to it. */
async function signIn(says: readonly (string | number[])[], password?: string): Promise<Buffer> {
	const from = new Bytes();
	const sent: Buffer[] = [];
	// A byte at a time: nothing arrives in the lengths the protocol names.
	const all = Buffer.concat(
		says.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part))),
	);
	for (const byte of all) from.push(Buffer.from([byte]));
	from.fail(new DisplayError("displayUnreachable"));
	const secret = () => (password === undefined ? undefined : Promise.resolve(Buffer.from(password)));
	await signInToDisplay(from, (bytes) => sent.push(bytes), secret);
	return Buffer.concat(sent);
}

const reason = (named: string) => (error: unknown) => error instanceof DisplayError && error.reason === named;
const CHALLENGE = Buffer.from("00112233445566778899aabbccddeeff", "hex");
const OK = [0, 0, 0, 0];

it("signs in to every version of the protocol", async () => {
	assert.equal((await signIn(["RFB 003.003\n", [0, 0, 0, 1]])).toString("latin1"), "RFB 003.003\n");
	assert.equal((await signIn(["RFB 003.007\n", [1, 1]])).toString("latin1"), "RFB 003.007\n\x01");
	assert.equal((await signIn(["RFB 003.008\n", [2, 2, 1], OK])).toString("latin1"), "RFB 003.008\n\x01");
	assert.equal((await signIn(["RFB 003.889\n", [1, 1], OK])).toString("latin1"), "RFB 003.008\n\x01");
	const answered = await signIn(["RFB 003.008\n", [2, 1, 2], [...CHALLENGE], OK], "secret");
	assert.deepEqual(answered.subarray(13), vncAnswer(CHALLENGE, Buffer.from("secret")));
});

it("says why a display lets nobody in", async () => {
	await assert.rejects(signIn(["HTTP/1.1 400 "]), reason("displayNotVnc"));
	await assert.rejects(signIn(["RFB 003"]), reason("displayUnreachable"));
	await assert.rejects(signIn(["RFB 003.008\n", [0]]), reason("displayUnreachable"));
	await assert.rejects(signIn(["RFB 003.008\n", [1, 2]]), reason("displayNeedsPassword"));
	await assert.rejects(signIn(["RFB 003.008\n", [1, 19]], "secret"), reason("displayNoSecurity"));
	const wrong = signIn(["RFB 003.008\n", [1, 2], [...CHALLENGE], [0, 0, 0, 1]], "wrong");
	await assert.rejects(wrong, reason("displayBadPassword"));
});

it("answers a challenge as VNC's DES does", () => {
	// DES of a zero block with the zero key, as its published test vectors have it.
	const answer = vncAnswer(Buffer.alloc(16), Buffer.alloc(0));
	assert.equal(answer.toString("hex"), "8ca64de9c1b123a78ca64de9c1b123a7");
});

it("passes looks and holds back what changes the display without Control", () => {
	const format = Buffer.alloc(20);
	const encodings = Buffer.from([2, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 1]);
	const update = Buffer.from([3, 1, 0, 0, 0, 0, 1, 0, 1, 0]);
	const key = Buffer.from([4, 1, 0, 0, 0, 0, 0, 97]);
	const pointer = Buffer.from([5, 1, 0, 9, 0, 9]);
	const text = Buffer.from([6, 0, 0, 0, 0, 0, 0, 2, 104, 105]);
	const clipboard = Buffer.from([6, 0, 0, 0, 255, 255, 255, 252, 1, 0, 0, 1]);
	const fence = Buffer.from([248, 0, 0, 0, 0, 0, 0, 1, 1, 7]);
	const size = Buffer.concat([Buffer.from([251, 0, 4, 0, 3, 0, 1, 0]), Buffer.alloc(16)]);
	const scan = Buffer.from([255, 0, 0, 1, 0, 0, 0, 97, 0, 0, 0, 30]);
	const looks = [format, encodings, update, fence];
	const changes = [key, pointer, text, clipboard, size, scan];
	const all = Buffer.concat([format, key, encodings, pointer, update, text, clipboard, fence, size, scan]);
	for (const step of [1, 7, all.length]) {
		const watching = new ViewerMessages();
		const driving = new ViewerMessages();
		const seen: Buffer[] = [];
		const driven: Buffer[] = [];
		for (let at = 0; at < all.length; at += step) {
			seen.push(...watching.push(all.subarray(at, at + step), false));
			driven.push(...driving.push(all.subarray(at, at + step), true));
		}
		assert.deepEqual(Buffer.concat(seen), Buffer.concat(looks));
		assert.equal(driven.length, looks.length + changes.length);
		assert.deepEqual(Buffer.concat(driven), all);
	}
	assert.throws(() => new ViewerMessages().push(Buffer.from([77]), true), /unknown type/);
	assert.throws(() => new ViewerMessages().push(Buffer.from([6, 0, 0, 0, 127, 0, 0, 0]), true), /too much/);
});
