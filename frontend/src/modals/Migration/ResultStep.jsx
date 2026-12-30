import { CircleCheck, TriangleAlert } from "lucide-react";
import { ApiErrorContent, Button, ErrorAlert } from "src/components";
import { intl, T } from "src/locale";
import { failedStepOf, moveAsApiError, stepName } from "src/modules/DatabaseMove";
import { lockedListItems } from "src/modules/LockedLists";
import { KINDS, splitNotes } from "src/modules/Migration";
import { StatusAlert } from "src/pages/Settings/StatusAlert";
import { Notes } from "./Notes";

const engineLabel = (engine) => intl.formatMessage({ id: `settings.database.engine.${engine}` });
const stepLabel = (move) => stepName(failedStepOf(move), (id) => intl.formatMessage({ id }));

// the move to a server, apart from the takeover: a failed one leaves everything in SQLite
function MoveResult({ move, busy, onRetry }) {
	if (move === null) return null;
	if (move.result === "restarted") {
		return (
			<StatusAlert variant="success" icon={CircleCheck} className="mb-3">
				<T id="migration.move.done" data={{ engine: engineLabel(move.engine) }} />
			</StatusAlert>
		);
	}
	if (move.result === "timeout") {
		return (
			<StatusAlert
				variant="warning"
				icon={TriangleAlert}
				className="mb-3"
				id="settings.database.move.restart-timeout"
			/>
		);
	}
	return (
		<ErrorAlert className="mb-3">
			<div className="font-medium">
				<T id="migration.move.failed" data={{ engine: engineLabel(move.engine) }} />
			</div>
			{move.move ? (
				<div>
					<T id="settings.database.move.failed" data={{ step: stepLabel(move.move) }} />
				</div>
			) : null}
			{move.error || move.move ? (
				<ApiErrorContent error={move.error ?? moveAsApiError(move.move.error)} />
			) : (
				<div>
					<T id="migration.move.interrupted" />
				</div>
			)}
			<Button className="mt-2" size="sm" onClick={onRetry} isLoading={busy}>
				<T id="migration.move.retry" />
			</Button>
		</ErrorAlert>
	);
}

/**
 * @param {Object}   props
 * @param {Object}   props.result   the answer of the takeover
 * @param {Object}   props.preview  for the notes that need something from the user
 * @param {?Object}  props.move     { result, engine, move?, error? }, null when the data stays where it is
 * @param {boolean}  props.busy     a move is being started or runs
 * @param {Function} props.onRetryMove
 */
function ResultStep({ result, preview, move, busy, onRetryMove }) {
	const offline = result.offlineHosts ?? [];
	const locked = lockedListItems(result.lockedAccessLists ?? []);
	return (
		<>
			<StatusAlert variant="success" icon={CircleCheck} className="mb-3">
				<div className="font-medium">
					<T id="migration.result.done" />
				</div>
				<ul className="mt-1 list-disc pl-5">
					{KINDS.filter(([key]) => result.counts[key] > 0).map(([key, labelId]) => (
						<li key={key}>
							<T
								id="settings.backup.restore.count"
								data={{ type: intl.formatMessage({ id: labelId }), count: result.counts[key] }}
							/>
						</li>
					))}
				</ul>
				<div className="mt-1 wrap-anywhere">
					<T id="migration.result.backup" data={{ name: result.automaticBackup }} />
				</div>
			</StatusAlert>
			<MoveResult move={move} busy={busy} onRetry={onRetryMove} />
			{offline.length > 0 ? (
				<StatusAlert variant="warning" icon={TriangleAlert} className="mb-3">
					<div className="font-medium">
						<T id="settings.backup.restore.offline-hosts" data={{ count: offline.length }} />
					</div>
					<ul className="max-h-64 list-disc overflow-auto pl-5">
						{offline.map((host) => (
							<li key={`${host.type}-${host.id}`} className="mb-1">
								<span className="font-medium wrap-anywhere">{host.domain}</span>
								{host.error ? (
									<pre className="mt-1 text-sm break-words whitespace-pre-wrap">{host.error}</pre>
								) : null}
							</li>
						))}
					</ul>
				</StatusAlert>
			) : null}
			{locked.length > 0 ? (
				<StatusAlert variant="warning" icon={TriangleAlert} className="mb-3">
					<T id="settings.backup.restore.locked-lists.title" data={{ count: locked.length }} />
					<ul className="max-h-64 list-disc overflow-auto pl-5 wrap-anywhere">
						{locked.map((list) => (
							<li key={list.key}>
								<T
									id="settings.backup.restore.locked-lists.item"
									data={{ name: list.name, users: list.users }}
								/>
							</li>
						))}
					</ul>
				</StatusAlert>
			) : null}
			{result.runtimeFailed?.length > 0 ? (
				<StatusAlert variant="warning" icon={TriangleAlert} className="mb-3">
					<T id="settings.backup.restore.runtime-failed" data={{ groups: result.runtimeFailed.join(", ") }} />
				</StatusAlert>
			) : null}
			<Notes titleId="migration.preview.attention" notes={splitNotes(preview.notes).attention} />
		</>
	);
}

export { ResultStep };
