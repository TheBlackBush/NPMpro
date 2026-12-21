import { Badge } from "src/components/ui/badge";
import { intl } from "src/locale";
import { rateLimitBadge } from "src/modules/RateLimit";

/**
 * The rate limit badge after the domain names of a host: the rate and unit, and a dry run badge while the limit only
 * logs. Nothing shows while the limit is off. The title and the screen reader text give the full words.
 *
 * @param {Object} props
 * @param {Object} props.host  the host (camelCase API object)
 */
export function RateLimitBadge({ host }) {
	const badge = rateLimitBadge(host);
	if (!badge) return null;
	const unit = intl.formatMessage({
		id: host.npmproRateLimitUnit === "m" ? "rate-limit.unit.minute" : "rate-limit.unit.second",
	});
	const title = intl.formatMessage({ id: badge.titleId }, { ...badge.values, unit });
	return (
		<>
			<Badge variant="secondary" title={title} className="mr-2">
				<span aria-hidden="true">{intl.formatMessage({ id: badge.textId }, badge.values)}</span>
				<span className="sr-only">{title}</span>
			</Badge>
			{badge.dryRun ? (
				<Badge variant="outline">{intl.formatMessage({ id: "rate-limit.badge.dry-run" })}</Badge>
			) : null}
		</>
	);
}
