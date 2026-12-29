import { ScrollTextIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { EmptyState } from "src/components/Monitoring";
import { Card, CardContent } from "src/components/ui/card";
import { useDeadHosts, useProxyHosts, useRedirectionHosts, useStreams } from "src/hooks";
// by path, not from the hooks barrel: a barrel export would pull the stream code into the startup chunk
import { useLiveLogSources } from "src/hooks/useLiveLogSources";
import { useLogStream } from "src/hooks/useLogStream";
import { intl, T } from "src/locale";
import { hideLinesId } from "src/modules/HiddenTraffic";
import {
	ANNOUNCE_MS,
	emptyMessageId,
	lineRowCount,
	liveHostGroups,
	newLineCount,
	offReasonId,
	SEARCH_DEBOUNCE_MS,
	STATUS_CLASSES,
	serverNoteId,
	settleSource,
	streamUrl,
} from "src/modules/LiveLog";
import { LiveLogRows } from "./LiveLogRows";
import { LiveLogToolbar } from "./LiveLogToolbar";

const SETTINGS = "/settings/monitoring";
const NOTES_WITHOUT_LINK = ["monitoring.live.note.waiting", "monitoring.load-error"];

// the card in place of the lines: a source that is off
function LiveLogOff({ reason, toolbar }) {
	return (
		<Card className="gap-0 py-0">
			{toolbar}
			<CardContent className="border-t">
				<EmptyState
					icon={ScrollTextIcon}
					title={<T id={offReasonId(reason)} />}
					subtitle={<T id="monitoring.live.off.subtitle" />}
					to={SETTINGS}
					action={<T id="monitoring.live.off.action" />}
				/>
			</CardContent>
		</Card>
	);
}

// the typed text, applied after the pause in typing
const useDebounced = (value, ms) => {
	const [applied, setApplied] = useState(value);
	useEffect(() => {
		const timer = setTimeout(() => setApplied(value), ms);
		return () => clearTimeout(timer);
	}, [value, ms]);
	return applied;
};

const CONNECTION_IDS = {
	connecting: "monitoring.live.connection.connecting",
	live: "monitoring.live.connection.live",
	reconnecting: "monitoring.live.connection.reconnecting",
	closed: "monitoring.live.connection.closed",
};

// one polite region: connection changes at once, the lines that arrived at most every ANNOUNCE_MS, never while paused
const useAnnouncements = (stream, active, resetKey) => {
	const [note, setNote] = useState({ id: 0, text: "" });
	const latest = useRef(stream.state);
	const from = useRef(1);
	latest.current = stream.state;

	// a changed filter or source is a fresh stream: its lines count from the start
	// biome-ignore lint/correctness/useExhaustiveDependencies: resetKey is the trigger
	useEffect(() => {
		from.current = 1;
	}, [resetKey]);

	useEffect(() => {
		if (active) {
			setNote((prev) => ({
				id: prev.id + 1,
				text: intl.formatMessage({ id: CONNECTION_IDS[stream.connection] }),
			}));
		}
	}, [active, stream.connection]);

	useEffect(() => {
		const timer = setInterval(() => {
			const { rows, paused, nextKey } = latest.current;
			if (paused) {
				return;
			}
			if (nextKey < from.current) {
				from.current = 1;
			}
			const count = newLineCount(rows, from.current);
			from.current = nextKey;
			if (count > 0) {
				setNote((prev) => ({
					id: prev.id + 1,
					text: intl.formatMessage({ id: "monitoring.live.announce" }, { count }),
				}));
			}
		}, ANNOUNCE_MS);
		return () => clearInterval(timer);
	}, []);
	return note;
};

/** The Live log tab: the toolbar, the server note, then the lines (or the card of a source that is off). */
export default function LiveLog() {
	const [chosen, setChosen] = useState(null);
	const [host, setHost] = useState("");
	const [status, setStatus] = useState([]);
	const [text, setText] = useState("");
	const [redact, setRedact] = useState(true);
	// only while the settings hide local lines: this view can show them, the settings stay
	const [hideLocal, setHideLocal] = useState(true);
	const q = useDebounced(text, SEARCH_DEBOUNCE_MS);

	const { data: sourceData, isError: sourcesFailed } = useLiveLogSources();
	const { data: proxy } = useProxyHosts();
	const { data: redirection } = useRedirectionHosts();
	const { data: dead } = useDeadHosts();
	const { data: streams } = useStreams();
	// the tab opens on the first nginx source that is on, else the backend log, and stays there until the user picks
	// another (a later sources answer does not move it); nothing opens before the sources are known
	const loaded = sourceData !== undefined;
	const source = settleSource(chosen, sourceData?.sources) ?? "backend";
	if (chosen === null && loaded) {
		setChosen(source);
	}
	const entry = sourceData?.sources.find((item) => item.id === source);
	const off = entry?.available === false;
	const hideLocalId = off ? null : hideLinesId(sourceData?.hidden, source);

	const params =
		off || !loaded
			? null
			: { source, host, status: STATUS_CLASSES.filter((name) => status.includes(name)), q, redact, hideLocal };
	const stream = useLogStream(params);
	const note = useAnnouncements(stream, !off, params && streamUrl(params));
	const { state } = stream;

	const changeSource = (next) => {
		setChosen(next);
		setHost("");
	};

	const toolbar = (
		<LiveLogToolbar
			source={source}
			onSource={changeSource}
			sources={sourceData?.sources}
			host={host}
			onHost={setHost}
			hostGroups={liveHostGroups({ source, proxy, redirection, dead, streams })}
			status={status}
			onStatus={setStatus}
			text={text}
			onSearchChange={setText}
			redact={redact}
			onRedact={setRedact}
			disabled={off}
			hideLocal={hideLocal}
			onHideLocal={setHideLocal}
			hideLocalId={hideLocalId}
			connection={stream.connection}
			closedReason={stream.closedReason}
			onReconnect={stream.reconnect}
			paused={state.paused}
			pending={lineRowCount(state.pending)}
			onPause={stream.pause}
			onResume={stream.resume}
			onClear={stream.clear}
			lineCount={lineRowCount(state.rows)}
		/>
	);
	// a failed sources request opens nothing, so the note says why; a failed refetch keeps the sources it had
	const failed = !loaded && sourcesFailed;
	const noteId = failed ? "monitoring.load-error" : off ? null : serverNoteId(stream.serverState);
	const settingsLink = noteId !== null && !NOTES_WITHOUT_LINK.includes(noteId);

	return (
		<>
			<div className="sr-only" role="status" aria-live="polite">
				<span key={note.id}>{note.text}</span>
			</div>
			{off ? (
				<LiveLogOff reason={entry.reason} toolbar={toolbar} />
			) : (
				<Card className="gap-0 overflow-hidden py-0">
					{toolbar}
					{noteId ? (
						<p className="m-0 flex flex-wrap items-center gap-x-2 border-t px-4 py-2 text-sm text-muted-foreground">
							<T id={noteId} />
							{settingsLink ? (
								<Link to={SETTINGS} className="text-primary underline underline-offset-2">
									<T id="monitoring.live.off.action" />
								</Link>
							) : null}
						</p>
					) : null}
					<div className="border-t">
						<LiveLogRows
							state={state}
							source={source}
							q={q}
							emptyId={emptyMessageId({
								source,
								q,
								host,
								status,
								hidesLocal: hideLocalId !== null && hideLocal,
							})}
							onSeen={stream.seen}
						/>
					</div>
				</Card>
			)}
		</>
	);
}
