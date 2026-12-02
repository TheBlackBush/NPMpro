import { ArrowDownIcon, ChevronRightIcon, CopyIcon } from "lucide-react";
import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { StatusBadge } from "src/components";
import { Button } from "src/components/ui/button";
import { cn } from "src/lib/utils";
import { intl, T } from "src/locale";
import { isFollowing, splitHighlight } from "src/modules/LiveLog";
import { formatBytes, statusTone } from "src/modules/Monitoring";
import { showError, showSuccess } from "src/notifications";

const DIVIDERS = {
	opened: "monitoring.live.divider.opened",
	rotated: "monitoring.live.divider.rotated",
	gap: "monitoring.live.divider.gap",
	skipped: "monitoring.live.divider.skipped",
};

// below md a row stacks (time and status, host, request, client and size); from md on it is one grid line. The cells
// are in the order of the columns, `order-*` sets the stacked order.
const ROW =
	"flex w-full min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 py-1.5 text-start text-sm outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset md:grid md:gap-x-3";
const ACCESS_GRID = "md:grid-cols-[1rem_4.5rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,3fr)_3.5rem_4.5rem]";
const STREAM_GRID =
	"md:grid-cols-[1rem_4.5rem_minmax(0,0.6fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_3.5rem_minmax(0,1.4fr)_4.5rem]";

// numbers line up on the right, like their cells
const END_COLUMNS = ["monitoring.live.column.size", "monitoring.live.column.duration"];

const COLUMNS = {
	access: [
		"monitoring.live.column.time",
		"monitoring.live.column.host",
		"monitoring.live.column.client",
		"monitoring.live.column.request",
		"monitoring.live.column.status",
		"monitoring.live.column.size",
	],
	stream: [
		"monitoring.live.column.time",
		"monitoring.live.column.stream",
		"monitoring.live.column.client",
		"monitoring.live.column.protocol",
		"monitoring.live.column.status",
		"monitoring.live.column.traffic",
		"monitoring.live.column.duration",
	],
};

const CELL = {
	chevron: "order-first -me-1 self-center md:order-none md:me-0",
	time: "order-1 tabular-nums text-muted-foreground md:order-none",
	status: "order-2 ms-auto md:order-none md:ms-0",
	host: "order-3 min-w-0 basis-full font-medium break-all md:order-none md:basis-auto",
	request: "order-4 min-w-0 basis-full font-mono text-xs break-all md:order-none md:basis-auto",
	client: "order-5 min-w-0 font-mono text-xs break-all text-muted-foreground md:order-none",
	size: "order-6 ms-auto text-xs text-muted-foreground md:order-none md:ms-0 md:text-end",
	plain: "order-5 min-w-0 text-xs break-all text-muted-foreground md:order-none",
};

const two = (n) => String(n).padStart(2, "0");
// HH:mm:ss in the local time zone (date-fns format would add its formatter table to a startup chunk)
const clock = (ms) => {
	const date = new Date(ms);
	return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
};

const dash = (value, text = String(value)) => (value === null || value === undefined ? "-" : text);

function Highlight({ text, q }) {
	let at = 0;
	return splitHighlight(text, q).map((part) => {
		const key = at;
		at += part.text.length;
		return part.mark ? (
			<mark key={key} className="rounded-sm bg-warning/40 px-0.5 text-foreground">
				{part.text}
			</mark>
		) : (
			<Fragment key={key}>{part.text}</Fragment>
		);
	});
}

function Detail({ id, row, source, q }) {
	const raw = useRef(null);
	const { fields } = row;
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(row.raw);
			showSuccess(intl.formatMessage({ id: "monitoring.live.copied" }));
		} catch {
			// no clipboard access (plain http, a browser setting): say so and select the line for a manual copy
			showError(intl.formatMessage({ id: "monitoring.live.copy-failed" }));
			if (raw.current) window.getSelection()?.selectAllChildren(raw.current);
		}
	};
	return (
		<div id={id} className="flex flex-col gap-2 border-t bg-muted/40 px-3 py-2">
			<div ref={raw} className="font-mono text-xs break-all whitespace-pre-wrap text-foreground">
				<Highlight text={row.raw} q={q} />
			</div>
			{source === "access" ? (
				<dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
					<dt className="text-muted-foreground">
						<T id="monitoring.live.detail.user-agent" />
					</dt>
					<dd className="m-0 break-all">{fields.userAgent || "-"}</dd>
					<dt className="text-muted-foreground">
						<T id="monitoring.live.detail.request-time" />
					</dt>
					<dd className="m-0">{dash(fields.requestTime, `${fields.requestTime} s`)}</dd>
					<dt className="text-muted-foreground">
						<T id="monitoring.live.detail.remote-user" />
					</dt>
					<dd className="m-0 break-all">{fields.remoteUser || "-"}</dd>
				</dl>
			) : null}
			<div>
				<Button type="button" variant="outline" size="sm" onClick={copy}>
					<CopyIcon data-icon="inline-start" aria-hidden="true" />
					<T id="monitoring.live.copy" />
				</Button>
			</div>
		</div>
	);
}

function AccessCells({ fields, q }) {
	const target = `${fields.method} ${fields.target}`.trim();
	return (
		<>
			<span className={CELL.host}>
				<Highlight text={fields.host} q={q} />
			</span>
			<span className={CELL.client}>
				<Highlight text={fields.ip} q={q} />
			</span>
			<span className={CELL.request}>
				<Highlight text={target} q={q} />
			</span>
			<span className={CELL.status}>
				<StatusBadge tone={statusTone(fields.status)} dot={false}>
					{fields.status}
				</StatusBadge>
			</span>
			<span className={CELL.size}>{formatBytes(fields.bytes)}</span>
		</>
	);
}

function StreamCells({ fields, q }) {
	const sent = dash(fields.sent, formatBytes(fields.sent));
	const received = dash(fields.received, formatBytes(fields.received));
	return (
		<>
			<span className={cn(CELL.host, "font-mono")}>{dash(fields.port)}</span>
			<span className={CELL.client}>
				<Highlight text={fields.ip} q={q} />
			</span>
			<span className={CELL.plain}>{fields.protocol || "-"}</span>
			<span className={CELL.status}>
				<StatusBadge tone={statusTone(fields.status)} dot={false}>
					{fields.status}
				</StatusBadge>
			</span>
			<span className={CELL.plain}>{`${sent} / ${received}`}</span>
			<span className={cn(CELL.size)}>{dash(fields.duration, `${fields.duration} s`)}</span>
		</>
	);
}

// a parsed line is a button that opens its detail; a line that did not parse (and every error or TLS line) is text
function LogRowBase({ row, source, q }) {
	const [open, setOpen] = useState(false);
	const { fields } = row;
	if (!fields) {
		return (
			<div
				data-row-key={row.key}
				className="px-3 py-1.5 font-mono text-xs break-all whitespace-pre-wrap text-foreground"
			>
				<Highlight text={row.raw} q={q} />
			</div>
		);
	}
	const stream = source === "stream";
	const detailId = `live-detail-${row.key}`;
	return (
		<div data-row-key={row.key} className="border-b border-border/50">
			<button
				type="button"
				aria-expanded={open}
				aria-controls={open ? detailId : undefined}
				className={cn(ROW, stream ? STREAM_GRID : ACCESS_GRID)}
				onClick={() => setOpen(!open)}
			>
				<ChevronRightIcon
					className={cn(
						CELL.chevron,
						"size-4 shrink-0 text-muted-foreground transition-transform",
						open && "rotate-90",
					)}
					aria-hidden="true"
				/>
				<span className={CELL.time}>{clock(fields.time)}</span>
				{stream ? <StreamCells fields={fields} q={q} /> : <AccessCells fields={fields} q={q} />}
			</button>
			{open ? <Detail id={detailId} row={row} source={source} q={q} /> : null}
		</div>
	);
}

const LogRow = memo(LogRowBase);

function Divider({ row }) {
	return (
		<div data-row-key={row.key} className="flex items-center gap-3 px-3 py-1.5 text-xs text-muted-foreground">
			<span className="h-px flex-1 bg-border" aria-hidden="true" />
			<span>
				<T id={DIVIDERS[row.divider]} data={{ count: row.count }} />
			</span>
			<span className="h-px flex-1 bg-border" aria-hidden="true" />
		</div>
	);
}

function ColumnHeads({ source }) {
	const ids = COLUMNS[source];
	return (
		<div
			className={cn(
				"sticky top-0 z-10 hidden gap-x-3 border-b bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground md:grid",
				source === "stream" ? STREAM_GRID : ACCESS_GRID,
			)}
		>
			<span aria-hidden="true" />
			{ids.map((id) => (
				<span key={id} className={END_COLUMNS.includes(id) ? "text-end" : undefined}>
					<T id={id} />
				</span>
			))}
		</div>
	);
}

/**
 * The lines of the view, oldest first. The container follows the end while the reader is at the bottom (within the
 * slack), keeps the position of the first visible line when it is not (also when the cap drops lines at the top or
 * the "dropped" note appears), and shows the jump button for the lines it did not scroll to.
 */
function LiveLogRows({ state, source, q, emptyId, onSeen }) {
	const { rows, paused, unseen, dropped } = state;
	const box = useRef(null);
	const following = useRef(true);
	const anchor = useRef(null);
	const wasPaused = useRef(paused);
	const [atEnd, setAtEnd] = useState(true);

	// the first row that is at least partly in view, and its distance from the top edge
	const measureAnchor = () => {
		const el = box.current;
		anchor.current = null;
		for (const child of el.querySelectorAll("[data-row-key]")) {
			if (child.offsetTop + child.offsetHeight > el.scrollTop) {
				anchor.current = { key: child.dataset.rowKey, delta: child.offsetTop - el.scrollTop };
				return;
			}
		}
	};

	// rows is a dependency on purpose: the effect runs after every change of the lines
	// biome-ignore lint/correctness/useExhaustiveDependencies: see above
	useLayoutEffect(() => {
		const el = box.current;
		if (rows.length === 0 || (wasPaused.current && !paused)) {
			following.current = true;
		}
		wasPaused.current = paused;
		if (following.current) {
			el.scrollTop = el.scrollHeight;
		} else if (anchor.current) {
			const target = el.querySelector(`[data-row-key="${anchor.current.key}"]`);
			if (target) {
				el.scrollTop = target.offsetTop - anchor.current.delta;
			}
		}
		setAtEnd(following.current);
		// the anchor is only used while the reader is not at the end
		if (!following.current) {
			measureAnchor();
		}
	}, [rows, paused]);

	useEffect(() => {
		if (atEnd && unseen > 0) {
			onSeen();
		}
	}, [atEnd, unseen, onSeen]);

	const onScroll = () => {
		const el = box.current;
		const now = isFollowing(el.scrollHeight, el.scrollTop, el.clientHeight);
		following.current = now;
		setAtEnd(now);
		if (!now) {
			measureAnchor();
		}
	};

	const jump = () => {
		const el = box.current;
		following.current = true;
		el.scrollTop = el.scrollHeight;
		setAtEnd(true);
		onSeen();
		// the button goes away at the end: keep the keyboard focus on the lines instead of the page
		el.focus({ preventScroll: true });
	};

	const onKeyDown = (event) => {
		if (event.key === "End" && event.target === event.currentTarget) {
			event.preventDefault();
			jump();
		}
	};

	const structured = source === "access" || source === "stream";
	return (
		<div className="relative">
			{/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: the focused region scrolls by keyboard and End jumps to the last line */}
			<section
				ref={box}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs the focus for keyboard scrolling
				tabIndex={0}
				aria-label={intl.formatMessage({ id: "monitoring.live.rows" })}
				className="relative h-[70vh] min-h-80 overflow-y-auto outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset md:h-[60vh]"
				onScroll={onScroll}
				onKeyDown={onKeyDown}
			>
				{structured ? <ColumnHeads source={source} /> : null}
				{rows.length === 0 ? (
					<p className="m-0 px-3 py-8 text-center text-sm text-muted-foreground">
						<T id={emptyId} />
					</p>
				) : null}
				{dropped ? (
					<div className="px-3 py-1.5 text-center text-xs text-muted-foreground">
						<T id="monitoring.live.dropped" />
					</div>
				) : null}
				{rows.map((row) =>
					row.kind === "divider" ? (
						<Divider key={row.key} row={row} />
					) : (
						<LogRow key={row.key} row={row} source={source} q={q} />
					),
				)}
			</section>
			{!atEnd && !paused && unseen > 0 ? (
				<div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
					<Button type="button" size="sm" className="pointer-events-auto max-sm:w-full" onClick={jump}>
						<ArrowDownIcon data-icon="inline-start" aria-hidden="true" />
						<T id="monitoring.live.jump" data={{ count: unseen }} />
					</Button>
				</div>
			) : null}
		</div>
	);
}

export { LiveLogRows };
