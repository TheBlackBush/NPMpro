const CLIENT_CAP = 2000;
const STATUS_CLASSES = ["2xx", "3xx", "4xx", "5xx", "other"];

const RENDER_MS = 250;
const HIDDEN_CLOSE_MS = 300000;
const MAX_SESSION_REOPENS = 3;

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
			return { ...state, rows: [], pending: [], dropped: false };
		case "seen":
			return state.unseen === 0 ? state : { ...state, unseen: 0 };
		case "reset":
			return { ...initialState(), paused: state.paused };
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

const connectionState = (readyState, lastClosed, wasOpen = false) => {
	if (readyState === 1) {
		return "live";
	}
	if (readyState === 0) {
		return lastClosed || wasOpen ? "reconnecting" : "connecting";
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

const reconnectAction = (reason, reconnect, sessionReopens = 0) => {
	if (reason === "session") {
		return sessionReopens < MAX_SESSION_REOPENS ? "refresh-then-reopen" : "none";
	}
	return reconnect ? "browser" : "none";
};

// hiddenSince is the time the tab became hidden, or null while it is visible
const shouldCloseHidden = (hiddenSince, now) => hiddenSince !== null && now - hiddenSince >= HIDDEN_CLOSE_MS;

export {
	CLIENT_CAP,
	closedMessageId,
	connectionState,
	droppedCount,
	HIDDEN_CLOSE_MS,
	initialState,
	MAX_SESSION_REOPENS,
	RENDER_MS,
	reconnectAction,
	reduce,
	STATUS_CLASSES,
	shouldCloseHidden,
	splitHighlight,
	streamUrl,
};
