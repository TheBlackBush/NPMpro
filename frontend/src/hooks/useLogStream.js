import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAuthState } from "src/context/AuthContext";
import {
	connectionState,
	HIDDEN_CLOSE_MS,
	initialState,
	RENDER_MS,
	reconnectAction,
	reduce,
	shouldCloseHidden,
	snapshotFor,
	streamUrl,
} from "src/modules/LiveLog";

const parse = (event) => {
	try {
		return JSON.parse(event.data);
	} catch {
		return null;
	}
};

/**
 * One live log connection. Events are reduced into a working state at once and published to subscribers at
 * most every RENDER_MS, so a busy log renders a few times a second instead of once per line.
 * A manual reopen (session refresh, hidden tab) cannot send Last-Event-ID, so it starts fresh with history.
 */
const createLogStore = (refresh, initialUrl) => {
	const listeners = new Set();
	let working = initialState();
	let es = null;
	let url = initialUrl;
	let wasOpen = false;
	let sessionReopens = 0;
	let lastClosed = null;
	let refreshing = false;
	let serverState;
	let generation = 0;
	let publishTimer = null;
	let hiddenSince = null;
	let hiddenTimer = null;
	let closedForHidden = false;
	let snapshot = { url, state: working, connection: initialUrl === null ? "closed" : "connecting" };

	const connection = () => (es ? connectionState(es.readyState, lastClosed, wasOpen, refreshing) : "closed");

	const build = () => {
		snapshot = {
			url,
			state: working,
			connection: connection(),
			closedReason: lastClosed?.reason,
			serverState,
		};
		for (const listener of listeners) {
			listener();
		}
	};

	const publishNow = () => {
		if (publishTimer !== null) {
			clearTimeout(publishTimer);
			publishTimer = null;
		}
		build();
	};

	const schedule = () => {
		if (publishTimer === null) {
			publishTimer = setTimeout(() => {
				publishTimer = null;
				build();
			}, RENDER_MS);
		}
	};

	const dispatch = (action) => {
		const next = reduce(working, action);
		if (next !== working) {
			working = next;
			schedule();
		}
	};

	const detach = () => {
		generation += 1;
		if (es) {
			es.close();
			es = null;
		}
	};

	const handleClosed = async (data) => {
		const action = reconnectAction(data.reason, data.reconnect, sessionReopens);
		// a session that cannot be refreshed any more stays closed with its reason
		lastClosed = action === "none" ? { ...data, reconnect: false } : data;
		if (action === "browser") {
			schedule();
			return;
		}
		const mine = generation;
		es?.close();
		if (action === "refresh-then-reopen") {
			sessionReopens += 1;
			refreshing = true;
			schedule();
			await refresh();
			if (mine === generation) {
				open();
			}
			return;
		}
		publishNow();
	};

	const open = () => {
		detach();
		working = reduce(working, { type: "reset" });
		serverState = undefined;
		lastClosed = null;
		refreshing = false;
		wasOpen = false;
		closedForHidden = false;
		if (url === null) {
			publishNow();
			return;
		}
		es = new EventSource(url);
		es.addEventListener("open", () => {
			wasOpen = true;
			lastClosed = null;
			schedule();
		});
		es.addEventListener("error", schedule);
		es.addEventListener("line", (event) => {
			const data = parse(event);
			if (data) {
				dispatch({ type: "line", data });
			}
		});
		es.addEventListener("live", () => {
			sessionReopens = 0;
			dispatch({ type: "live" });
		});
		es.addEventListener("gap", () => dispatch({ type: "gap" }));
		es.addEventListener("skipped", (event) => dispatch({ type: "skipped", count: parse(event)?.count ?? 0 }));
		es.addEventListener("state", (event) => {
			const data = parse(event);
			if (data) {
				serverState = data;
				dispatch({ type: "state", state: data.state });
				schedule();
			}
		});
		es.addEventListener("closed", (event) => {
			const data = parse(event);
			if (data) {
				void handleClosed(data);
			}
		});
		publishNow();
	};

	const armHidden = () => {
		clearTimeout(hiddenTimer);
		hiddenSince = Date.now();
		hiddenTimer = setTimeout(() => {
			if (es && shouldCloseHidden(hiddenSince, Date.now())) {
				detach();
				closedForHidden = true;
				publishNow();
			}
		}, HIDDEN_CLOSE_MS);
	};

	const onVisibility = () => {
		if (document.hidden) {
			armHidden();
			return;
		}
		hiddenSince = null;
		clearTimeout(hiddenTimer);
		hiddenTimer = null;
		if (closedForHidden) {
			open();
		}
	};

	return {
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		getSnapshot: () => snapshot,
		start: (nextUrl) => {
			url = nextUrl;
			document.addEventListener("visibilitychange", onVisibility);
			sessionReopens = 0;
			open();
			if (url !== null && document.hidden) {
				armHidden();
			}
		},
		stop: () => {
			document.removeEventListener("visibilitychange", onVisibility);
			clearTimeout(hiddenTimer);
			hiddenTimer = null;
			if (publishTimer !== null) {
				clearTimeout(publishTimer);
				publishTimer = null;
			}
			detach();
			hiddenSince = null;
		},
		pause: () => dispatch({ type: "pause" }),
		resume: () => dispatch({ type: "resume" }),
		clear: () => dispatch({ type: "clear" }),
		seen: () => dispatch({ type: "seen" }),
		reconnect: () => {
			sessionReopens = 0;
			open();
		},
	};
};

const useLogStream = (params) => {
	const { refresh } = useAuthState();
	const refreshRef = useRef(refresh);
	const url = params ? streamUrl(params) : null;
	const [store] = useState(() => createLogStore(() => refreshRef.current(false), url));

	useEffect(() => {
		refreshRef.current = refresh;
	}, [refresh]);

	useEffect(() => {
		store.start(url);
		return () => store.stop();
	}, [store, url]);

	const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
	return {
		...snapshotFor(snapshot, url),
		pause: store.pause,
		resume: store.resume,
		clear: store.clear,
		seen: store.seen,
		reconnect: store.reconnect,
	};
};

export { useLogStream };
