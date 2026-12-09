import { RotateCw } from "lucide-react";
import { useState } from "react";
import { Button } from "src/components/Button";
import { T } from "src/locale";

/**
 * A button that runs a retry and shows it is working until the request ends. onRetry reports its own result (a toast),
 * so a failed request is not handled here.
 *
 * @param {Object} props
 * @param {() => Promise<unknown>} props.onRetry
 * @param {import("react").ReactNode} [props.children]  the label, Retry by default
 * @param {string} [props.size]  the app Button size, sm by default
 * @param {string} [props.className]
 */
export function HostRetryButton({ onRetry, children, size = "sm", className, disabled, ...rest }) {
	const [busy, setBusy] = useState(false);
	const run = async () => {
		setBusy(true);
		try {
			await onRetry();
		} finally {
			setBusy(false);
		}
	};
	return (
		<Button {...rest} size={size} className={className} isLoading={busy} disabled={disabled} onClick={run}>
			<RotateCw data-icon="inline-start" aria-hidden="true" />
			{children ?? <T id="action.retry" />}
		</Button>
	);
}
