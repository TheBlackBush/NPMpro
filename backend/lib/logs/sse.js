/**
 * One server-sent event. The `id:` line comes first when given, `data` is one JSON object on one line.
 *
 * @param   {string} event
 * @param   {object} data
 * @param   {string} [id]
 * @returns {string}
 */
export const sseEvent = (event, data, id) =>
	`${id === undefined ? "" : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * A comment line (heartbeat, opening bytes); clients ignore it.
 *
 * @param   {string} text
 * @returns {string}
 */
export const sseComment = (text) => `: ${text}\n\n`;

/**
 * The reconnect delay a browser's EventSource uses.
 *
 * @param   {number} ms
 * @returns {string}
 */
export const sseRetry = (ms) => `retry: ${ms}\n\n`;
