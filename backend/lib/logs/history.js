import fsPromises from "node:fs/promises";

const NEWLINE = 10;

const toLine = (bytes) => {
	const end = bytes.length > 0 && bytes.at(-1) === 13 ? bytes.length - 1 : bytes.length;
	return bytes.toString("utf8", 0, end);
};

/**
 * The last `count` complete lines of a file that `accept` keeps, oldest first. It reads backwards in `step`
 * chunks and stops at `count` matches, the start of the file, or after `maxBytes`. Lines are split on the newline
 * byte before decoding, so a multi-byte character across a chunk boundary stays whole. A trailing line without a
 * newline is left out (the tailer sends it once it is complete). A missing file gives an empty list.
 *
 * @param   {string}   path
 * @param   {object}   options
 * @param   {number}   options.count
 * @param   {Function} options.accept
 * @param   {number}   [options.step]
 * @param   {number}   [options.maxBytes]
 * @param   {object}   [options.fs]
 * @param   {{inode: number, offset: number}} [options.end]  read backwards from this offset instead of the size, only
 *   when the open file has this inode and is at least that long (the tailer's start position, so history and live
 *   lines do not overlap)
 * @returns {Promise<string[]>}
 */
export const readHistory = async (
	path,
	{ count, accept, step = 65536, maxBytes = 8388608, fs = fsPromises, end: limit },
) => {
	if (!(count > 0)) {
		return [];
	}
	let handle;
	try {
		handle = await fs.open(path, "r");
	} catch (error) {
		if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
			return [];
		}
		throw error;
	}
	const found = [];
	try {
		const st = await handle.stat();
		let pos = limit && Number(st.ino) === limit.inode && st.size >= limit.offset ? limit.offset : st.size;
		let total = 0;
		let carry = Buffer.alloc(0);
		let tailDropped = false;
		while (pos > 0 && total < maxBytes && found.length < count) {
			const length = Math.min(step, pos, maxBytes - total);
			const chunk = Buffer.alloc(length);
			pos -= length;
			total += length;
			const { bytesRead } = await handle.read(chunk, 0, length, pos);
			let data = Buffer.concat([chunk.subarray(0, bytesRead), carry]);
			if (!tailDropped) {
				const last = data.lastIndexOf(NEWLINE);
				if (last < 0) {
					carry = data;
					continue;
				}
				data = data.subarray(0, last);
				tailDropped = true;
			}
			let body = data;
			if (pos > 0) {
				const first = data.indexOf(NEWLINE);
				if (first < 0) {
					carry = data;
					continue;
				}
				carry = data.subarray(0, first);
				body = data.subarray(first + 1);
			} else {
				carry = Buffer.alloc(0);
			}
			let end = body.length;
			for (let i = body.length - 1; i >= -1 && found.length < count; i--) {
				if (i === -1 || body[i] === NEWLINE) {
					const line = toLine(body.subarray(i + 1, end));
					end = i;
					if (line !== "" && accept(line)) {
						found.push(line);
					}
				}
			}
		}
	} finally {
		await handle.close();
	}
	return found.reverse();
};
