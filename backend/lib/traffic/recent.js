/**
 * The most recent requests, in memory only (empty after a restart): the newest `overall` entries and the newest
 * `perHost` entries per stored host key, so a busy host cannot push a quiet host's entries out of its own list.
 * Entries are `{ time, host, method, path, status, bytes, country, netClass, ip? }` with time in ms. Each class ("local",
 * "tailscale", none) has room for as many entries of its own, so when a class is hidden the lists are still full.
 *
 * @param   {Object}  [options]
 * @param   {number}  [options.overall]
 * @param   {number}  [options.perHost]
 * @returns {{add: Function, list: Function, forgetIps: Function, keepHosts: Function, clear: Function}}
 */
const createRecent = ({ overall = 200, perHost = 50 } = {}) => {
	// class (null: none) -> entries, oldest first; seq orders entries with the same time by arrival
	let all = new Map();
	let byHost = new Map();
	let seq = 0;

	const push = (rooms, item, max) => {
		let list = rooms.get(item.netClass);
		if (!list) {
			list = [];
			rooms.set(item.netClass, list);
		}
		list.push(item);
		if (list.length > max) list.splice(0, list.length - max);
	};

	// the newest `max` entries by arrival of the classes that are shown: with nothing hidden the list one room would hold
	const shown = (rooms, hide, max) =>
		[...(rooms ?? [])]
			.filter(([netClass]) => !hide.includes(netClass))
			.flatMap(([, list]) => list)
			.sort((a, b) => a.seq - b.seq)
			.slice(-max);

	const newestFirst = (a, b) => b.time - a.time || b.seq - a.seq;

	const output = ({ seq: _seq, netClass: _netClass, ...entry }) => entry;

	const everyItem = () => [all, ...byHost.values()].flatMap((rooms) => [...rooms.values()].flat());

	return {
		add: (entry) => {
			const item = { ...entry, netClass: entry.netClass ?? null, seq: seq++ };
			push(all, item, overall);
			if (!byHost.has(item.host)) byHost.set(item.host, new Map());
			push(byHost.get(item.host), item, perHost);
		},

		/**
		 * @param   {Object}         [options]
		 * @param   {string[]|null}  [options.keys]   stored host keys; null for the overall list
		 * @param   {string[]}       [options.hide]   classes left out ("local", "tailscale")
		 * @param   {number}         [options.limit]
		 * @returns {Object[]}  copies, newest first
		 */
		list: ({ keys = null, hide = [], limit = 100 } = {}) => {
			const source =
				keys === null
					? shown(all, hide, overall)
					: [...new Set(keys)].flatMap((key) => shown(byHost.get(key), hide, perHost));
			return source.sort(newestFirst).slice(0, limit).map(output);
		},

		/** Removes the IP from every kept entry ("show visitor IPs" was switched off). */
		forgetIps: () => {
			for (const item of everyItem()) delete item.ip;
		},

		/**
		 * Drops the per host lists of keys that are no longer counted (the host was removed or renamed); their
		 * entries stay in the overall list until newer ones push them out.
		 *
		 * @param {Set<string>} keys  the host keys still in use
		 */
		keepHosts: (keys) => {
			for (const key of byHost.keys()) if (!keys.has(key)) byHost.delete(key);
		},

		clear: () => {
			all = new Map();
			byHost = new Map();
		},
	};
};

export { createRecent };
