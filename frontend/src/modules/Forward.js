const forwardSummary = ({ forwardScheme, forwardHost, forwardPort }) => {
	if (!forwardHost || forwardScheme === "empty") return "";
	if (forwardScheme !== "path") {
		const [host, ...path] = forwardHost.split("/");
		return [`${forwardScheme}://${host}${forwardPort ? `:${forwardPort}` : ""}`, ...path].join("/");
	}
	return forwardHost;
};

/** where a redirection host leads; "$scheme" keeps the visitor's scheme and is left out */
const redirectionSummary = ({ forwardScheme, forwardDomainName }) =>
	forwardScheme === "$scheme" ? forwardDomainName : `${forwardScheme}://${forwardDomainName}`;

/** where a stream leads: the host, and the port when it has one */
const streamTarget = ({ forwardingHost, forwardingPort }) =>
	`${forwardingHost}${forwardingPort ? `:${forwardingPort}` : ""}`;

/** the Destination column's "+N" and its title, or null without extra servers */
const moreServersLabel = (row) => {
	const count = Array.isArray(row?.npmproServers) ? row.npmproServers.length : 0;
	return count > 0 ? { text: `+${count}`, count } : null;
};

export { forwardSummary, moreServersLabel, redirectionSummary, streamTarget };
