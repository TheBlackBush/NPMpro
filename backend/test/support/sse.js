// A client of the server-sent events of the API tests: fetch with an AbortController and a parser over the body
// stream. `next` waits for the next event (or comment) that matches; every parsed block is kept in `events`.

const parseBlock = (block) => {
	const out = { event: undefined, id: undefined, data: undefined, comment: undefined };
	for (const line of block.split("\n")) {
		if (line.startsWith(":")) {
			out.comment = line.slice(1).trim();
		} else if (line.startsWith("id: ")) {
			out.id = line.slice(4);
		} else if (line.startsWith("event: ")) {
			out.event = line.slice(7);
		} else if (line.startsWith("data: ")) {
			out.data = JSON.parse(line.slice(6));
		}
	}
	return out;
};

/**
 * @param   {string} base  the server address
 * @param   {object} options  `path` (under /api) and `headers`
 * @returns {Promise<{status: number, headers: Headers, body: any, events: object[], next: Function, close: Function}>}
 */
const openSse = async (base, { path, headers = {} }) => {
	const controller = new AbortController();
	const res = await fetch(`${base}/api${path}`, { headers, signal: controller.signal });
	const events = [];
	const waiters = new Set();
	let done = false;
	const wake = () => {
		for (const waiter of [...waiters]) {
			waiter();
		}
	};
	const result = {
		status: res.status,
		headers: res.headers,
		body: undefined,
		events,
		close: () => controller.abort(),
		next: (predicate = () => true, timeoutMs = 2000) =>
			new Promise((resolve, reject) => {
				let cursor = result.cursor ?? 0;
				const timer = setTimeout(() => {
					waiters.delete(check);
					reject(
						new Error(
							`no matching event within ${timeoutMs} ms; seen: ${JSON.stringify(events.slice(cursor))}`,
						),
					);
				}, timeoutMs);
				const check = () => {
					while (cursor < events.length) {
						const item = events[cursor];
						cursor += 1;
						if (predicate(item)) {
							result.cursor = cursor;
							clearTimeout(timer);
							waiters.delete(check);
							resolve(item);
							return;
						}
					}
					if (done) {
						clearTimeout(timer);
						waiters.delete(check);
						reject(new Error(`the stream ended; seen: ${JSON.stringify(events)}`));
					}
				};
				waiters.add(check);
				check();
			}),
	};
	if (!res.headers.get("content-type")?.includes("text/event-stream")) {
		result.body = await res.json().catch(() => undefined);
		return result;
	}
	const pump = async () => {
		const decoder = new TextDecoder();
		let buffer = "";
		try {
			for await (const chunk of res.body) {
				buffer += decoder.decode(chunk, { stream: true });
				let cut = buffer.indexOf("\n\n");
				while (cut !== -1) {
					const block = buffer.slice(0, cut);
					buffer = buffer.slice(cut + 2);
					if (block.trim() !== "") {
						events.push(parseBlock(block));
					}
					cut = buffer.indexOf("\n\n");
				}
				wake();
			}
		} catch {
			// aborted by close()
		}
		done = true;
		wake();
	};
	pump().catch(() => {});
	return result;
};

export { openSse };
