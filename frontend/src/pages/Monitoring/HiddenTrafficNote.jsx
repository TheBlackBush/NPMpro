import { EyeOffIcon } from "lucide-react";
import { Link } from "react-router";
import { formatDateTime, T } from "src/locale";
import { hiddenNote } from "src/modules/HiddenTraffic";

const WRONG_ADDRESS_LINK =
	"https://github.com/TheBlackBush/NPMpro/wiki/Troubleshooting#the-logs-show-the-wrong-client-ips";
const LINK = "text-primary underline underline-offset-2";

/**
 * The line under the toolbar of Traffic while local traffic is hidden: how much is left out, until when the numbers
 * still include it, and what to check when nothing is left.
 */
function HiddenTrafficNote({ hidden, requests }) {
	const note = hiddenNote(hidden, requests);
	if (!note) return null;
	return (
		<div className="flex items-start gap-2 text-sm text-muted-foreground" data-hidden-traffic>
			<EyeOffIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
			<p className="m-0">
				<T id={note.id} data={{ count: note.count }} />{" "}
				{note.since ? (
					<>
						<T id="monitoring.hidden.since" data={{ date: formatDateTime(note.since) }} />{" "}
					</>
				) : null}
				{note.all ? (
					<>
						<T id="monitoring.hidden.all" />{" "}
						<a href={WRONG_ADDRESS_LINK} target="_blank" rel="noopener noreferrer" className={LINK}>
							<T id="monitoring.hidden.all.link" />
						</a>{" "}
						·{" "}
					</>
				) : null}
				<Link to="/settings/monitoring" className={LINK}>
					<T id="monitoring.live.off.action" />
				</Link>
			</p>
		</div>
	);
}

export { HiddenTrafficNote };
