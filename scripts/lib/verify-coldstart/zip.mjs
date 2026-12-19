/**
 * A small zip writer on `node:zlib`, so the verification needs no `zip` program.
 *
 * Writes deflate-compressed entries with Unix file modes. No Zip64: at most
 * 65535 entries and 4 GiB, far above a Lambda deployment package.
 *
 * @module scripts/lib/verify-coldstart/zip
 */

import { deflateRawSync } from "node:zlib";

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) {
			c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[n] = c >>> 0;
	}
	return table;
})();

/**
 * CRC-32 of a buffer.
 *
 * @param {Buffer} data - Bytes
 * @returns {number} Unsigned 32-bit CRC
 * @example
 * crc32(Buffer.from("123456789")); // 0xcbf43926
 */
export function crc32(data) {
	let crc = 0xffffffff;
	for (let i = 0; i < data.length; i++) {
		crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

/** 1980-01-01 00:00:00 in DOS format. A fixed value makes the zip reproducible. */
const DOS_TIME = 0;
const DOS_DATE = 0x21;
const UTF8_FLAG = 0x0800;
const VERSION_MADE_BY_UNIX = (3 << 8) | 20;
const VERSION_NEEDED = 20;
const DEFAULT_MODE = 0o100644;

/**
 * Create a zip archive.
 *
 * @param {Array<{name: string, data: Buffer, mode?: number}>} entries - Files. `name` uses `/` and no leading `/`. `mode` is the Unix mode (default 0o100644)
 * @returns {Buffer} The zip file content
 * @throws {Error} When there are too many entries or a name is not a safe relative path
 * @example
 * const zip = createZip([{ name: "index.js", data: Buffer.from("exports.handler = async () => 1;") }]);
 */
export function createZip(entries) {
	if (entries.length > 0xffff) {
		throw new Error("Too many zip entries");
	}
	const localParts = [];
	const centralParts = [];
	let offset = 0;

	for (const entry of entries) {
		if (typeof entry.name !== "string" || entry.name === "" || entry.name.startsWith("/") || entry.name.split("/").includes("..")) {
			throw new Error(`Unsafe zip entry name: ${String(entry.name)}`);
		}
		const name = Buffer.from(entry.name, "utf8");
		const raw = entry.data;
		const compressed = deflateRawSync(raw, { level: 6 });
		const useDeflate = compressed.length < raw.length;
		const body = useDeflate ? compressed : raw;
		const method = useDeflate ? 8 : 0;
		const crc = crc32(raw);
		const mode = entry.mode ?? DEFAULT_MODE;

		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(VERSION_NEEDED, 4);
		local.writeUInt16LE(UTF8_FLAG, 6);
		local.writeUInt16LE(method, 8);
		local.writeUInt16LE(DOS_TIME, 10);
		local.writeUInt16LE(DOS_DATE, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(body.length, 18);
		local.writeUInt32LE(raw.length, 22);
		local.writeUInt16LE(name.length, 26);
		local.writeUInt16LE(0, 28);
		localParts.push(local, name, body);

		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(VERSION_MADE_BY_UNIX, 4);
		central.writeUInt16LE(VERSION_NEEDED, 6);
		central.writeUInt16LE(UTF8_FLAG, 8);
		central.writeUInt16LE(method, 10);
		central.writeUInt16LE(DOS_TIME, 12);
		central.writeUInt16LE(DOS_DATE, 14);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(body.length, 20);
		central.writeUInt32LE(raw.length, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt16LE(0, 30);
		central.writeUInt16LE(0, 32);
		central.writeUInt16LE(0, 34);
		central.writeUInt16LE(0, 36);
		central.writeUInt32LE((mode << 16) >>> 0, 38);
		central.writeUInt32LE(offset, 42);
		centralParts.push(central, name);

		offset += local.length + name.length + body.length;
	}

	const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(centralSize, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...localParts, ...centralParts, end]);
}
