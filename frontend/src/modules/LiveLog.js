const CLIENT_CAP = 2000;
const STATUS_CLASSES = ["2xx", "3xx", "4xx", "5xx", "other"];

const HOST_SOURCES = ["access", "stream", "error", "tls"];
const STATUS_SOURCES = ["access", "stream"];

const streamUrl = ({ source, host, status, q, redact }) => {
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
	if (redact === false) {
		params.set("redact", "0");
	}
	return `/api/monitoring/logs/stream?${params}`;
};

const initialState = () => ({ rows: [], pending: [], paused: false, dropped: false, nextKey: 1, unseen: 0 });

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
			return append(state, [row], 1);
		}
		case "live":
			return state.rows.some((row) => row.history) || state.pending.some((row) => row.history)
				? append(state, [divider("opened")], 0)
				: state;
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
			return { ...state, rows: [], pending: [] };
		case "seen":
			return { ...state, unseen: 0 };
		case "reset":
			return initialState();
		default:
			return state;
	}
};

const droppedCount = (prev, next) => {
	if (next.rows.length === 0) {
		return prev.rows.length;
	}
	const first = next.rows[0].key;
	return prev.rows.filter((row) => row.key < first).length;
};

const splitHighlight = (text, q) => {
	if (!q) {
		return [{ text, mark: false }];
	}
	const haystack = text.toLowerCase();
	const needle = q.toLowerCase();
	const parts = [];
	let from = 0;
	let at = haystack.indexOf(needle, from);
	while (at !== -1) {
		if (at > from) {
			parts.push({ text: text.slice(from, at), mark: false });
		}
		parts.push({ text: text.slice(at, at + needle.length), mark: true });
		from = at + needle.length;
		at = haystack.indexOf(needle, from);
	}
	if (from < text.length || parts.length === 0) {
		parts.push({ text: text.slice(from), mark: false });
	}
	return parts;
};

const connectionState = (readyState, lastClosed) => {
	if (readyState === 1) {
		return "live";
	}
	if (readyState === 0) {
		return lastClosed ? "reconnecting" : "connecting";
	}
	return lastClosed?.reconnect ? "reconnecting" : "closed";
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

const reconnectAction = (reason, reconnect) => {
	if (reason === "session") {
		return "refresh-then-reopen";
	}
	return reconnect ? "browser" : "none";
};

export {
	CLIENT_CAP,
	closedMessageId,
	connectionState,
	droppedCount,
	initialState,
	reconnectAction,
	reduce,
	STATUS_CLASSES,
	splitHighlight,
	streamUrl,
};
