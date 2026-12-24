// Reads single files out of a zip on disk: its directory is read once, each file when it is asked for. Only what `zip`
// writes for `vendor/drawio/editor.zip` is read: stored and deflated entries of an archive below 4 GiB.

import { type FileHandle, open } from "node:fs/promises";

/** A file in the zip: its bytes as the zip holds them, and as a gzip body when they are deflated. */
export type ZipFile = {
	readonly gzip: boolean;
	readonly bytes: Uint8Array;
};

type Entry = {
	readonly at: number;
	readonly packed: number;
	readonly size: number;
	readonly crc: number;
	readonly deflated: boolean;
};

const END = 0x06054b50;
const DIRECTORY = 0x02014b50;
const LOCAL = 0x04034b50;
/** The end record without a comment. */
const END_SIZE = 22;
const LOCAL_SIZE = 30;
/** A gzip member's head: deflate, no name, no time. */
const GZIP_HEAD = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);

/** Zip `path`. */
export class Zip {
	readonly #path: string;
	#directory: Promise<ReadonlyMap<string, Entry>> | undefined;

	constructor(path: string) {
		this.#path = path;
	}

	/** File `name`, `undefined` for one the zip doesn't have. */
	async read(name: string): Promise<ZipFile | undefined> {
		await using file = await open(this.#path);
		this.#directory ??= directoryOf(file);
		const entry = (await this.#directory).get(name);
		if (entry === undefined) return undefined;
		const local = await bytesAt(file, entry.at, LOCAL_SIZE);
		if (local.readUInt32LE(0) !== LOCAL) throw new Error(`zip: no file at ${entry.at} (${name})`);
		const start = entry.at + LOCAL_SIZE + local.readUInt16LE(26) + local.readUInt16LE(28);
		const packed = await bytesAt(file, start, entry.packed);
		if (!entry.deflated) return { gzip: false, bytes: packed };
		const tail = Buffer.alloc(8);
		tail.writeUInt32LE(entry.crc, 0);
		tail.writeUInt32LE(entry.size, 4);
		return { gzip: true, bytes: Buffer.concat([GZIP_HEAD, packed, tail]) };
	}
}

async function directoryOf(file: FileHandle): Promise<ReadonlyMap<string, Entry>> {
	const { size } = await file.stat();
	const end = await bytesAt(file, size - END_SIZE, END_SIZE);
	if (end.readUInt32LE(0) !== END) throw new Error("zip: no directory at the end");
	const directory = await bytesAt(file, end.readUInt32LE(16), end.readUInt32LE(12));
	const entries = new Map<string, Entry>();
	let at = 0;
	for (let left = end.readUInt16LE(10); left > 0; left--) {
		if (directory.readUInt32LE(at) !== DIRECTORY) throw new Error("zip: a broken directory");
		const nameSize = directory.readUInt16LE(at + 28);
		entries.set(directory.toString("utf8", at + 46, at + 46 + nameSize), {
			deflated: directory.readUInt16LE(at + 10) === 8,
			crc: directory.readUInt32LE(at + 16),
			packed: directory.readUInt32LE(at + 20),
			size: directory.readUInt32LE(at + 24),
			at: directory.readUInt32LE(at + 42),
		});
		at += 46 + nameSize + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
	}
	return entries;
}

async function bytesAt(file: FileHandle, position: number, length: number): Promise<Buffer> {
	const buffer = Buffer.alloc(length);
	const { bytesRead } = await file.read(buffer, 0, length, position);
	if (bytesRead !== length) throw new Error("zip: cut short");
	return buffer;
}
