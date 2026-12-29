const CLIENT_CAP = 2000;
const STATUS_CLASSES = ["2xx", "3xx", "4xx", "5xx", "other"];

const RENDER_MS = 250;
const HIDDEN_CLOSE_MS = 300000;
const MAX_SESSION_REOPENS = 3;
const FOLLOW_SLACK_PX = 24;
const SEARCH_DEBOUNCE_MS = 500;
const ANNOUNCE_MS = 10000;

const HOST_SOURCES = ["access", "stream", "error", "tls"];
const STATUS_SOURCES = ["access", "stream"];

const streamUrl = ({ source, host, status, q, redact, hideLocal }) => {
	const params = new URLSearchParams({ source });
	if (host && HOST_SOURCES.includes(source)) {
		params.set("host", host);
	}
	if (STATUS_SOURCES.includes(source) && status?.length > 0 && status.length < STATUS_CLASSES.length) {
		params.set("status", status.join(","));
	}
	const text = q?.trim();
	if (text) {
		params.set("q", text);
	}
	if (redact === false && HOST_SOURCES.includes(source)) {
		params.set("redact", "0");
	}
	if (hideLocal === false && HOST_SOURCES.includes(source)) {
		params.set("hide_local", "0");
	}
	return `/api/monitoring/logs/stream?${params}`;
};

const NGINX_SOURCES = ["access", "error", "stream", "tls"];

// the source the tab opens with: the first nginx source that is on (picker order), else the backend log, which is
// always there; also while the sources are not loaded yet
const defaultSource = (sources) =>
	NGINX_SOURCES.find((id) => sources?.find((s) => s.id === id)?.available) ?? "backend";

/**
 * The source the tab shows: the one already settled or picked, else the default once the sources are known, else
 * null (nothing opens yet). A settled source stays when a later sources answer changes what is on, so the view never
 * moves by itself; a source that went off then shows its off card.
 */
const settleSource = (current, sources) => current ?? (sources ? defaultSource(sources) : null);

// `opened` turns true with the first `live` event of a stream
const initialState = () => ({
	rows: [],
	pending: [],
	paused: false,
	dropped: false,
	nextKey: 1,
	unseen: 0,
	opened: false,
});

// Appends rows (to pending while paused), then enforces the cap: oldest rows first, then oldest pending.
const append = (state, built, lineCount) => {
	const next = { ...state, nextKey: state.nextKey + built.length };
	const keyed = built.map((row, i) => ({ ...row, key: state.nextKey + i }));
	if (state.paused) {
		next.pending = [...state.pending, ...keyed];
	} else {
		next.rows = [...state.rows, ...keyed];
		next.unseen = state.unseen + lineCount;
	}
	return trim(next);
};

const trim = (state) => {
	const excess = state.rows.length + state.pending.length - CLIENT_CAP;
	if (excess <= 0) {
		return state;
	}
	const fromRows = Math.min(excess, state.rows.length);
	return {
		...state,
		rows: state.rows.slice(fromRows),
		pending: state.pending.slice(excess - fromRows),
		dropped: true,
	};
};

const divider = (kind, extra = {}) => ({ kind: "divider", divider: kind, ...extra });

const reduce = (state, action) => {
	switch (action.type) {
		case "line": {
			const { raw, fields, history } = action.data;
			const row = { kind: "line", raw };
			if (fields !== undefined) {
				row.fields = fields;
			}
			if (history) {
				row.history = true;
			}
			// history after live: the browser reconnected without Last-Event-ID (no line with an id had arrived), so
			// the server sends the history again and the view starts over instead of showing it twice
			const base = history && state.opened ? reduce(state, { type: "reset" }) : state;
			return append(base, [row], 1);
		}
		case "live": {
			if (state.opened) {
				return state;
			}
			const opened = { ...state, opened: true };
			return state.rows.some((row) => row.history) || state.pending.some((row) => row.history)
				? append(opened, [divider("opened")], 0)
				: opened;
		}
		case "state":
			return action.state === "rotated" ? append(state, [divider("rotated")], 0) : state;
		case "gap":
			return append(state, [divider("gap")], 0);
		case "skipped":
			return append(state, [divider("skipped", { count: action.count })], 0);
		case "pause":
			return { ...state, paused: true };
		case "resume":
			return trim({ ...state, paused: false, rows: [...state.rows, ...state.pending], pending: [] });
		case "clear":
			return { ...state, rows: [], pending: [], dropped: false };
		case "seen":
			return state.unseen === 0 ? state : { ...state, unseen: 0 };
		case "reset":
			// the keys keep rising, so a row of the new stream never takes over the open detail of an old one
			return { ...initialState(), paused: state.paused, nextKey: state.nextKey };
		default:
			return state;
	}
};

/**
 * What the page may draw for `url`. After a change of the source or a filter the store still holds the stream before it
 * for one render; its rows have the fields of their own source, so the columns of another source cannot show them.
 */
const snapshotFor = (snapshot, url) =>
	snapshot.url === url
		? snapshot
		: {
				url,
				state: reduce(snapshot.state, { type: "reset" }),
				connection: url === null ? "closed" : "connecting",
			};

const droppedCount = (prev, next) => {
	if (next.rows.length === 0) {
		return prev.rows.length;
	}
	const first = next.rows[0].key;
	return prev.rows.filter((row) => row.key < first).length;
};

// The server matches raw.toLowerCase().includes(q.toLowerCase()). Lower-casing can change the length of a
// character, so the match is found in the lower-cased text and mapped back to whole characters of the original.
const splitHighlight = (text, q) => {
	const needle = q?.trim().toLowerCase();
	if (!needle) {
		return [{ text, mark: false }];
	}
	let lower = "";
	const starts = [];
	const ends = [];
	for (const char of text) {
		const at = ends.length === 0 ? 0 : ends[ends.length - 1];
		const piece = char.toLowerCase();
		lower += piece;
		starts.push(...new Array(piece.length).fill(at));
		ends.push(...new Array(piece.length).fill(at + char.length));
	}
	const parts = [];
	let done = 0;
	let found = lower.indexOf(needle);
	while (found !== -1) {
		const last = found + needle.length - 1;
		const from = Math.max(starts[found], done);
		const to = ends[last];
		if (to > from) {
			if (from > done) {
				parts.push({ text: text.slice(done, from), mark: false });
			}
			parts.push({ text: text.slice(from, to), mark: true });
			done = to;
		}
		found = lower.indexOf(needle, found + needle.length);
	}
	if (done < text.length || parts.length === 0) {
		parts.push({ text: text.slice(done), mark: false });
	}
	return parts;
};

// readyState 2 is closed for good (the browser gave up, or a refused retry), except while the store refreshes the
// session before it opens the stream again
const connectionState = (readyState, lastClosed, wasOpen = false, refreshing = false) => {
	if (readyState === 1) {
		return "live";
	}
	if (readyState === 0) {
		return lastClosed || wasOpen ? "reconnecting" : "connecting";
	}
	return refreshing ? "reconnecting" : "closed";
};

const closedMessageId = (reason) => {
	if (reason === "limit-user" || reason === "limit-total") {
		return "monitoring.live.closed.limit";
	}
	if (reason === "revoked") {
		return "monitoring.live.closed.revoked";
	}
	return "monitoring.live.closed.error";
};

const reconnectAction = (reason, reconnect, sessionReopens = 0) => {
	if (reason === "session") {
		return sessionReopens < MAX_SESSION_REOPENS ? "refresh-then-reopen" : "none";
	}
	return reconnect ? "browser" : "none";
};

// hiddenSince is the time the tab became hidden, or null while it is visible
const shouldCloseHidden = (hiddenSince, now) => hiddenSince !== null && now - hiddenSince >= HIDDEN_CLOSE_MS;

// which filters a source has: the host select (all but the backend log) and the status classes (access and stream)
const sourceUses = (source) => ({ host: HOST_SOURCES.includes(source), status: STATUS_SOURCES.includes(source) });

// the view follows the end while the last line is within the slack of the bottom of the container
const isFollowing = (scrollHeight, scrollTop, clientHeight) =>
	scrollHeight - scrollTop - clientHeight <= FOLLOW_SLACK_PX;

// log lines that arrived live (not history, not dividers) from the key `afterKey` on
const newLineCount = (rows, afterKey) =>
	rows.filter((row) => row.kind === "line" && !row.history && row.key >= afterKey).length;

const OFF_IDS = {
	"files-off": "monitoring.live.off.files",
	"tls-off": "monitoring.live.off.tls",
	"access-off": "monitoring.live.off.access",
};

// the text of a source reason; an unknown or missing one reads as the files switch
const offReasonId = (reason) => OFF_IDS[reason] ?? OFF_IDS["files-off"];

// the line under the toolbar for the last `state` event of the server, or null when there is nothing to say
const serverNoteId = (serverState) => {
	if (serverState?.state === "waiting") {
		return "monitoring.live.note.waiting";
	}
	return serverState?.state === "off" ? (OFF_IDS[serverState.reason] ?? null) : null;
};

// only the filters the source has count: a status left over from the access log is not shown on the error log
const emptyMessageId = ({ source, q, host, status, hidesLocal }) => {
	const uses = sourceUses(source);
	const filtered = q?.trim() || hidesLocal || (uses.host && host) || (uses.status && status?.length > 0);
	return filtered ? "monitoring.live.empty.filtered" : "monitoring.live.empty";
};

// the line rows of a list, not its dividers
const lineRowCount = (rows) => rows.filter((row) => row.kind === "line").length;

// Default site and Admin UI: only access lines carry them as their host, error and TLS lines are matched by domain name
const fixedHostOptions = (source) =>
	source === "access"
		? [
				{ value: "default", labelKey: "monitoring.live.host.default" },
				{ value: "npmpro", labelKey: "monitoring.live.host.admin" },
			]
		: [];

const hostOption = (value, label, extra = 0) => ({ value, label, extra });

// the groups of the Host select: the hosts by first domain name (the stream source: streams by incoming port)
const liveHostGroups = ({ source, proxy, redirection, dead, streams }) => {
	if (source === "stream") {
		const options = [...(streams ?? [])]
			.sort((a, b) => a.incomingPort - b.incomingPort)
			.map((stream) => hostOption(`stream-${stream.id}`, String(stream.incomingPort)));
		return options.length > 0 ? [{ key: "stream", labelKey: "streams", options }] : [];
	}
	const lists = [
		["proxy", "proxy-hosts", proxy],
		["redirection", "redirection-hosts", redirection],
		["dead", "dead-hosts", dead],
	];
	return lists
		.map(([key, labelKey, hosts]) => ({
			key,
			labelKey,
			options: (hosts ?? [])
				.filter((host) => host.domainNames?.length > 0)
				.map((host) => hostOption(`${key}-${host.id}`, host.domainNames[0], host.domainNames.length - 1)),
		}))
		.filter((group) => group.options.length > 0);
};

export {
	ANNOUNCE_MS,
	CLIENT_CAP,
	closedMessageId,
	connectionState,
	defaultSource,
	droppedCount,
	emptyMessageId,
	fixedHostOptions,
	HIDDEN_CLOSE_MS,
	initialState,
	isFollowing,
	lineRowCount,
	liveHostGroups,
	MAX_SESSION_REOPENS,
	newLineCount,
	offReasonId,
	RENDER_MS,
	reconnectAction,
	reduce,
	SEARCH_DEBOUNCE_MS,
	STATUS_CLASSES,
	serverNoteId,
	settleSource,
	shouldCloseHidden,
	snapshotFor,
	sourceUses,
	splitHighlight,
	streamUrl,
};
