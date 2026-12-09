import { HostRetryButton } from "src/components/HostRetryButton";
import { StatusBadge } from "src/components/StatusBadge";
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from "src/components/ui/popover";
import { T } from "src/locale";

// onRetry: writes the config again (only given when the user may manage the host)
export function StatusFormatter({ enabled, nginxOnline, nginxErr, onRetry, retryBusy }) {
	if (enabled && !nginxOnline) {
		return (
			<Popover>
				<PopoverTrigger asChild>
					<button
						type="button"
						className="inline-flex min-h-6 items-center rounded-4xl focus-visible:ring-[3px] focus-visible:ring-ring/50"
					>
						<StatusBadge tone="destructive" className="cursor-pointer">
							<T id="status.config-error" />
						</StatusBadge>
					</button>
				</PopoverTrigger>
				<PopoverContent side="bottom" className="w-auto max-w-sm">
					<PopoverHeader>
						<PopoverTitle>
							<T id="notification.nginx-config-error" />
						</PopoverTitle>
					</PopoverHeader>
					<pre className="m-0 font-mono text-xs break-words whitespace-pre-wrap">
						{nginxErr || <T id="status.config-error.unknown" />}
					</pre>
					{onRetry ? (
						<HostRetryButton onRetry={onRetry} disabled={retryBusy} className="mt-3 self-start" />
					) : null}
				</PopoverContent>
			</Popover>
		);
	}

	return (
		<StatusBadge tone={enabled ? "success" : "warning"} pulse={enabled}>
			<T id={enabled ? "online" : "disabled"} />
		</StatusBadge>
	);
}
