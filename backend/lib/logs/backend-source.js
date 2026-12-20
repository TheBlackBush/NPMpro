/**
 * The backend log in the shape of the nginx tailer pool, so the hub drives it like any other source. `state` is always
 * `live` (it never waits or rotates); `currentOffset` is the last sequence kept (`{ seq }`), where history is read up
 * to.
 *
 * @param   {{ring: Function, subscribe: Function}}  backend  the backend ring (lib/logs/backend-ring.js)
 * @returns {{subscribe: Function, ring: Function, state: Function, currentOffset: Function}}
 */
export const createBackendSource = (backend) => ({
	subscribe: async (_source, listener) => backend.subscribe(listener),
	ring: () => backend.ring(),
	state: () => "live",
	currentOffset: () => ({ seq: backend.ring().last(1).at(-1)?.seq ?? 0 }),
});

/**
 * The pool the hub gets: the nginx pool for the file sources, the backend source for `backend`.
 *
 * @param   {{subscribe: Function, ring: Function, state: Function, currentOffset: Function}}  pool
 * @param   {{subscribe: Function, ring: Function, state: Function, currentOffset: Function}}  backend
 * @returns {{subscribe: Function, ring: Function, state: Function, currentOffset: Function}}
 */
export const withBackendSource = (pool, backend) => {
	const pick = (source) => (source === "backend" ? backend : pool);
	return {
		subscribe: (source, listener) => pick(source).subscribe(source, listener),
		ring: (source) => pick(source).ring(source),
		state: (source) => pick(source).state(source),
		currentOffset: (source) => pick(source).currentOffset(source),
	};
};
