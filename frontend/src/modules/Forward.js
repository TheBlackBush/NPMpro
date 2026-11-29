const forwardSummary = ({ forwardScheme, forwardHost, forwardPort }) => {
	if (!forwardHost || forwardScheme === "empty") return "";
	if (forwardScheme !== "path") {
		const [host, ...path] = forwardHost.split("/");
		return [`${forwardScheme}://${host}${forwardPort ? `:${forwardPort}` : ""}`, ...path].join("/");
	}
	return forwardHost;
};

/** the Destination column's "+N" and its title, or null without extra servers */
const moreServersLabel = (row) => {
	const count = Array.isArray(row?.npmproServers) ? row.npmproServers.length : 0;
	return count > 0 ? { text: `+${count}`, count } : null;
};

export { forwardSummary, moreServersLabel };
