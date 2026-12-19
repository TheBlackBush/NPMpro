import { Component, lazy, Suspense } from "react";
import { ErrorBoundary } from "src/components/ErrorBoundary";
import { Skeleton } from "src/components/ui/skeleton";
import { T } from "src/locale";
import { formatCount } from "src/modules/Monitoring";

// the map library and the world shapes load on first use, so only pages with a map download them
const WorldMapCanvas = lazy(() => import("./WorldMapCanvas").then((m) => ({ default: m.WorldMapCanvas })));

// any other error of the map (the load boundary inside offers Reload for a chunk) stays in the map area, not the whole page
class MapErrorBoundary extends Component {
	state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	render() {
		if (!this.state.failed) return this.props.children;
		return (
			<div className="text-muted-foreground">
				<T id="monitoring.load-error" />
			</div>
		);
	}
}

/**
 * World map with countries shaded by a count (log scale, so one big country does not wash out the rest).
 * Unknown country codes ("--") and codes without a shape are skipped. Light and dark mode come from the theme tokens.
 *
 * @param {object} props
 * @param {{ country: string, requests?: number, count?: number }[]} props.countries
 * @param {string} props.label                       accessible name of the map
 * @param {"primary"|"destructive"} [props.tone]     colour of the shades, default "primary" (CrowdSec uses "destructive")
 * @param {(n: number) => string} [props.formatValue] legend number, default formatCount
 * @param {string} [props.countMessage]            plural message of the tooltip count, default "monitoring.requests"
 */
function WorldMap({
	countries,
	label,
	tone = "primary",
	formatValue = formatCount,
	countMessage = "monitoring.requests",
}) {
	return (
		<MapErrorBoundary>
			<ErrorBoundary>
				<Suspense fallback={<Skeleton className="aspect-[800/360] w-full" />}>
					<WorldMapCanvas
						countries={countries}
						label={label}
						tone={tone}
						formatValue={formatValue}
						countMessage={countMessage}
					/>
				</Suspense>
			</ErrorBoundary>
		</MapErrorBoundary>
	);
}

export { WorldMap };
