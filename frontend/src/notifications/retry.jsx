import { toast } from "sonner";
import { intl } from "src/locale";
import { retrySummary } from "src/modules/HostRetry";
import { showSuccess } from "./helpers";

/**
 * The toast of Retry on one host: success when its config is applied, an error with the nginx text when it still fails
 *
 * @param {{ npmproNginxOnline?: boolean, npmproNginxErr?: string }} row  the host the retry answered
 */
const showRetryResult = (row) => {
	if (row?.npmproNginxOnline !== false) {
		showSuccess(intl.formatMessage({ id: "host-retry.online" }));
		return;
	}
	toast.error(intl.formatMessage({ id: "host-retry.still-failing" }), {
		description: row.npmproNginxErr ? (
			<pre className="mt-2 whitespace-pre-wrap font-mono text-xs">{row.npmproNginxErr}</pre>
		) : undefined,
		duration: Number.POSITIVE_INFINITY,
	});
};

/**
 * The toast of a retry of many hosts: how many are online again and how many still fail, with a button to the list
 * of the failed ones when something still fails
 *
 * @param {{ fixed: number, failed: number }} counts
 * @param {{ onOpenList?: () => void }} [options]  opens the list of the hosts that still fail (not shown when absent)
 */
const showRetrySummary = (counts, { onOpenList } = {}) => {
	const { id, values } = retrySummary(counts);
	const message = intl.formatMessage({ id }, values);
	const action =
		counts.failed > 0 && onOpenList
			? { label: intl.formatMessage({ id: "host-retry.open-list" }), onClick: onOpenList }
			: undefined;
	if (counts.failed > 0) {
		toast.warning(intl.formatMessage({ id: "notification.warning" }), {
			description: message,
			action,
			duration: 10_000,
		});
	} else {
		toast.success(intl.formatMessage({ id: "notification.success" }), { description: message });
	}
};

export { showRetryResult, showRetrySummary };
