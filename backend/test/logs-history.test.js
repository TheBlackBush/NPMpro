import assert from "node:assert/strict";
import fsPromises, { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { readHistory } from "../lib/logs/history.js";

const BOOM = /boom/u;
const READ_FAILED = /read failed/u;
const STAT_FAILED = /stat failed/u;
const all = () => true;
let dir;
let n = 0;
const file = async (content) => {
	const p = path.join(dir, `f${n++}.log`);
	await writeFile(p, content);
	return p;
};
const numbered = (count) => Array.from({ length: count }, (_, i) => `line ${i + 1}`);

describe("readHistory", () => {
	before(async () => {
		dir = await mkdtemp(path.join(tmpdir(), "history-"));
	});
	after(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it("returns the last count lines, oldest first", async () => {
		const p = await file(`${numbered(300).join("\n")}\n`);
		const lines = await readHistory(p, { count: 200, accept: all });
		assert.equal(lines.length, 200);
		assert.equal(lines[0], "line 101");
		assert.equal(lines[199], "line 300");
	});

	it("keeps lines whole across step boundaries", async () => {
		const rows = Array.from({ length: 5000 }, (_, i) => `${String(i).padStart(4, "0")} ${"x".repeat(94)}`);
		const p = await file(`${rows.join("\n")}\n`);
		const lines = await readHistory(p, { count: 5000, accept: all });
		assert.deepEqual(lines, rows);
		const small = await readHistory(p, { count: 5000, accept: all, step: 1000 });
		assert.deepEqual(small, rows);
	});

	it("reads backwards from end.offset when the inode matches and the file is long enough", async () => {
		const p = await file("a\nb\nc\nd\n");
		const { ino } = await fsPromises.stat(p);
		const lines = await readHistory(p, { count: 10, accept: all, end: { inode: Number(ino), offset: 4 } });
		assert.deepEqual(lines, ["a", "b"]);
	});

	it("returns nothing when the inode differs from end (renamed rotation)", async () => {
		const p = await file("a\nb\nc\nd\n");
		const { ino } = await fsPromises.stat(p);
		await rename(p, `${p}.1`);
		await writeFile(p, "fresh1\nfresh2\n");
		assert.deepEqual(await readHistory(p, { count: 10, accept: all, end: { inode: Number(ino), offset: 8 } }), []);
	});

	it("returns nothing when the file is shorter than end.offset (copytruncate)", async () => {
		const p = await file("a\nb\nc\nd\n");
		const { ino } = await fsPromises.stat(p);
		await writeFile(p, "t1\n");
		assert.deepEqual(await readHistory(p, { count: 10, accept: all, end: { inode: Number(ino), offset: 8 } }), []);
		assert.deepEqual(await readHistory(p, { count: 10, accept: all, end: { inode: Number(ino), offset: 99 } }), []);
	});

	it("returns nothing for end null (the file was missing at the snapshot) even when it exists now", async () => {
		const p = await file("appeared\nlater\n");
		assert.deepEqual(await readHistory(p, { count: 10, accept: all, end: null }), []);
	});

	it("leaves out a trailing line without newline", async () => {
		const p = await file("a\nb\nc");
		assert.deepEqual(await readHistory(p, { count: 10, accept: all }), ["a", "b"]);
		const q = await file("partial only");
		assert.deepEqual(await readHistory(q, { count: 10, accept: all }), []);
	});

	it("leaves out a long unterminated tail that spans steps", async () => {
		const p = await file(`a\nb\n${"z".repeat(500)}`);
		assert.deepEqual(await readHistory(p, { count: 10, accept: all, step: 64 }), ["a", "b"]);
	});

	it("strips CRLF", async () => {
		const p = await file("a\r\nb\r\n");
		assert.deepEqual(await readHistory(p, { count: 10, accept: all }), ["a", "b"]);
	});

	it("returns the first line of a file shorter than one step", async () => {
		const p = await file("first\nsecond\n");
		assert.deepEqual(await readHistory(p, { count: 10, accept: all }), ["first", "second"]);
	});

	it("applies accept and stops at count matches", async () => {
		const p = await file(`${numbered(100).join("\n")}\n`);
		const even = (line) => Number(line.slice(5)) % 2 === 0;
		const lines = await readHistory(p, { count: 3, accept: even });
		assert.deepEqual(lines, ["line 96", "line 98", "line 100"]);
	});

	it("gives up after maxBytes", async () => {
		const rows = Array.from(
			{ length: 9 * 1024 * 10 + 1000 },
			(_, i) => `${String(i).padStart(7, "0")}${"y".repeat(99)}`,
		);
		// 106 bytes per line plus the newline
		const text = `${rows.join("\n")}\n`;
		const p = await file(text);
		const size = Buffer.byteLength(text);
		assert.ok(size > 9 * 1024 * 1024);
		const lines = await readHistory(p, { count: 100000, accept: (l) => Number(l.slice(0, 7)) % 1000 === 0 });
		assert.ok(lines.length > 0);
		const firstIndex = Number(lines[0].slice(0, 7));
		assert.ok(firstIndex * 107 >= size - 8 * 1024 * 1024, "only the last 8 MiB are read");
		assert.ok(lines.length < 100000);
		const small = await readHistory(p, { count: 100000, accept: all, maxBytes: 1000 });
		assert.ok(small.length > 0 && small.length <= 10);
		assert.equal(small.at(-1), rows.at(-1));
	});

	it("keeps a multi-byte character that spans a step boundary", async () => {
		const rows = Array.from({ length: 200 }, (_, i) => `${i} héllo wörld ✓ 日本語`);
		const p = await file(`${rows.join("\n")}\n`);
		for (const step of [7, 13, 64, 101]) {
			assert.deepEqual(await readHistory(p, { count: 200, accept: all, step }), rows, `step ${step}`);
		}
	});

	it("gives an empty list for a missing or empty file and for count 0", async () => {
		assert.deepEqual(await readHistory(path.join(dir, "nope.log"), { count: 10, accept: all }), []);
		const empty = await file("");
		assert.deepEqual(await readHistory(empty, { count: 10, accept: all }), []);
		let called = false;
		const spy = {
			open: () => {
				called = true;
				throw new Error("no");
			},
			stat: () => {
				called = true;
				throw new Error("no");
			},
		};
		const p = await file("a\n");
		assert.deepEqual(await readHistory(p, { count: 0, accept: all, fs: spy }), []);
		assert.equal(called, false);
	});

	it("drops empty lines", async () => {
		const p = await file("a\n\n\nb\n");
		assert.deepEqual(await readHistory(p, { count: 10, accept: all }), ["a", "b"]);
	});

	it("throws an error other than a missing file", async () => {
		const p = await file("a\n");
		for (const code of ["EACCES", "EMFILE", "EIO"]) {
			const fs = {
				open: () => Promise.reject(Object.assign(new Error(code), { code })),
			};
			await assert.rejects(readHistory(p, { count: 1, accept: all, fs }), { code });
		}
		for (const code of ["ENOENT", "ENOTDIR"]) {
			const fs = {
				open: () => Promise.reject(Object.assign(new Error(code), { code })),
			};
			assert.deepEqual(await readHistory(p, { count: 1, accept: all, fs }), []);
		}
	});

	describe("the file handle", () => {
		const spied = async (overrides = {}) => {
			const p = await file("a\nb\n");
			const real = await fsPromises.open(p, "r");
			const state = { closed: 0 };
			const handle = {
				stat: () => real.stat(),
				read: (...args) => real.read(...args),
				close: async () => {
					state.closed += 1;
					await real.close();
				},
				...overrides,
			};
			return { p, state, fs: { open: async () => handle } };
		};

		it("is closed after a normal read", async () => {
			const { p, state, fs } = await spied();
			assert.deepEqual(await readHistory(p, { count: 5, accept: all, fs }), ["a", "b"]);
			assert.equal(state.closed, 1);
		});

		it("is closed when accept throws", async () => {
			const { p, state, fs } = await spied();
			const accept = () => {
				throw new Error("boom");
			};
			await assert.rejects(readHistory(p, { count: 5, accept, fs }), BOOM);
			assert.equal(state.closed, 1);
		});

		it("is closed when read throws", async () => {
			const { p, state, fs } = await spied({
				read: () => Promise.reject(new Error("read failed")),
			});
			await assert.rejects(readHistory(p, { count: 5, accept: all, fs }), READ_FAILED);
			assert.equal(state.closed, 1);
		});

		it("is closed when stat throws", async () => {
			const { p, state, fs } = await spied({
				stat: () => Promise.reject(new Error("stat failed")),
			});
			await assert.rejects(readHistory(p, { count: 5, accept: all, fs }), STAT_FAILED);
			assert.equal(state.closed, 1);
		});
	});
});
